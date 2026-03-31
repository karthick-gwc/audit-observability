"use strict";
/**
 * server.ts — DEMO SERVER
 * ─────────────────────────────────────────────────────────────────────────────
 * This shows EXACTLY how to wire observability into your node-server-template.
 *
 * The TWO critical rules:
 *   1. import './observability/tracer'  ← MUST be LINE 1 (before express, sequelize, etc.)
 *   2. app.use(observabilityMiddleware()) ← BEFORE all route handlers
 * ─────────────────────────────────────────────────────────────────────────────
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
// ══════════════════════════════════════════════════════════════════════════════
// LINE 1: OTel tracer — patches Node internals BEFORE any other module loads
// ══════════════════════════════════════════════════════════════════════════════
require("./observability/tracer");
const express_1 = __importStar(require("express"));
const sequelize_1 = require("sequelize");
const observability_1 = require("./observability");
const health_1 = require("./endpoints/health");
// ── App setup ─────────────────────────────────────────────────────────────────
const app = (0, express_1.default)();
app.use(express_1.default.json());
// ── STEP 1: Add observability middleware BEFORE routes ────────────────────────
app.use((0, observability_1.observabilityMiddleware)());
// ── STEP 2: Sequelize setup ───────────────────────────────────────────────────
const sequelize = new sequelize_1.Sequelize({
    dialect: 'sqlite', // SQLite for demo — swap for mysql2/postgres in real service
    storage: ':memory:',
    logging: false, // OTel hooks handle logging, not Sequelize's own logger
});
// ── STEP 3: Attach DB observability hooks ─────────────────────────────────────
(0, observability_1.attachDbObservability)(sequelize);
// ── STEP 4: Start system metric polling ───────────────────────────────────────
(0, observability_1.startSystemMetrics)();
// ── STEP 5: Wire health check endpoints ──────────────────────────────────────
app.use((0, health_1.healthRouter)(sequelize));
// ── Demo model (in your real service this lives in src/db/models/) ────────────
class Temple extends sequelize_1.Model {
}
Temple.init({
    id: { type: sequelize_1.DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: sequelize_1.DataTypes.STRING, allowNull: false },
    city: { type: sequelize_1.DataTypes.STRING, allowNull: false },
    active: { type: sequelize_1.DataTypes.BOOLEAN, defaultValue: true },
}, { sequelize, modelName: 'Temple', tableName: 'temples' });
// ── Demo routes ───────────────────────────────────────────────────────────────
const templeRouter = (0, express_1.Router)();
// GET /temples — list all temples
templeRouter.get('/temples', async (req, res) => {
    const { city } = req.query;
    // Use trackedQuery for explicit DB tracking with model name
    const temples = await (0, observability_1.trackedQuery)(() => Temple.findAll({ where: city ? { city } : {} }), 'Temple', 'findAll');
    observability_1.logger.info({ count: temples.length, city: city ?? 'all' }, 'Temples fetched');
    res.json({ temples, count: temples.length });
});
// POST /temples — create a temple (business event tracking demo)
templeRouter.post('/temples', async (req, res) => {
    const { name, city } = req.body;
    if (!name || !city) {
        res.status(400).json({ error: 'Both "name" and "city" are required' });
        return;
    }
    const temple = await (0, observability_1.trackedQuery)(() => Temple.create({ name, city }), 'Temple', 'create');
    // Track business event — visible in Grafana as business_events_total{event="temple_created"}
    observability_1.businessEventCounter.add(1, {
        service: process.env.SERVICE_NAME ?? 'unknown',
        event: 'temple_created',
        city: city ?? 'unknown',
    });
    observability_1.logger.info({ templeId: temple.id, name, city }, 'Temple created');
    res.status(201).json(temple);
});
// GET /temples/slow — simulate a slow read for testing
templeRouter.get('/temples/slow', async (_req, res) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const temples = await (0, observability_1.trackedQuery)(() => Temple.findAll(), 'Temple', 'findAll');
    res.json({ simulated_delay_ms: 600, count: temples.length });
});
// GET /temples/:id — get one temple (demos :id route normalisation)
templeRouter.get('/temples/:id', async (req, res) => {
    const { id } = req.params;
    const temple = await (0, observability_1.trackedQuery)(() => Temple.findByPk(Number(id)), 'Temple', 'findByPk');
    if (!temple) {
        res.status(404).json({ error: 'Temple not found', id });
        return;
    }
    res.json(temple);
});
// DELETE /temples/:id — simulates a slow query for demo
templeRouter.delete('/temples/:id', async (req, res) => {
    const { id } = req.params;
    // Simulate a slow operation (demos slow query detection)
    await new Promise((r) => setTimeout(r, 600));
    await (0, observability_1.trackedQuery)(() => Temple.destroy({ where: { id: Number(id) } }), 'Temple', 'destroy');
    observability_1.logger.warn({ templeId: id }, 'Temple deleted');
    res.json({ deleted: true, id });
});
// GET /error-demo — intentional 500 for testing error tracking
app.get('/error-demo', (_req, res) => {
    observability_1.logger.error({ route: '/error-demo' }, 'Intentional error for observability testing');
    res.status(500).json({ error: 'This is a test error — check your error rate panel' });
});
app.get('/api/error', (_req, res) => {
    observability_1.logger.error({ route: '/api/error' }, 'Intentional error for observability testing');
    res.status(500).json({ error: 'This is a test error — check your error rate panel' });
});
app.use(templeRouter);
app.use('/api', templeRouter);
// ── Error handler ─────────────────────────────────────────────────────────────
app.use((err, req, res, _next) => {
    observability_1.logger.error({ err, route: req.path, method: req.method }, 'Unhandled error');
    res.status(500).json({ error: 'Internal server error', message: err.message });
});
// ── Bootstrap ────────────────────────────────────────────────────────────────
async function bootstrap() {
    await sequelize.sync({ force: true });
    // Seed demo data
    await Temple.bulkCreate([
        { name: 'Meenakshi Amman', city: 'Madurai' },
        { name: 'Brihadeeswara', city: 'Thanjavur' },
        { name: 'Ramanathaswamy', city: 'Rameswaram' },
    ]);
    const PORT = Number(process.env.PORT ?? 3000);
    app.listen(PORT, () => {
        observability_1.logger.info({ port: PORT, service: process.env.SERVICE_NAME }, 'Server started');
        console.log(`\n🚀 Demo server running on http://localhost:${PORT}`);
        console.log(`📊 Health:  http://localhost:${PORT}/health`);
        console.log(`🏛️  Temples: http://localhost:${PORT}/temples\n`);
    });
}
bootstrap().catch((err) => {
    observability_1.logger.error({ err }, 'Bootstrap failed');
    process.exit(1);
});
exports.default = app;
//# sourceMappingURL=server.js.map