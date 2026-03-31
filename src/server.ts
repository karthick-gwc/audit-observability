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

// ══════════════════════════════════════════════════════════════════════════════
// LINE 1: OTel tracer — patches Node internals BEFORE any other module loads
// ══════════════════════════════════════════════════════════════════════════════
import './observability/tracer';

import express, { Router, Request, Response, NextFunction } from 'express';
import { Sequelize, DataTypes, Model } from 'sequelize';
import {
  observabilityMiddleware,
  attachDbObservability,
  startSystemMetrics,
  logger,
  businessEventCounter,
  trackedQuery,
} from './observability';
import { healthRouter } from './endpoints/health';

// ── App setup ─────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());

// ── STEP 1: Add observability middleware BEFORE routes ────────────────────────
app.use(observabilityMiddleware());

// ── STEP 2: Sequelize setup ───────────────────────────────────────────────────
const sequelize = new Sequelize({
  dialect: 'sqlite',       // SQLite for demo — swap for mysql2/postgres in real service
  storage: ':memory:',
  logging: false,          // OTel hooks handle logging, not Sequelize's own logger
});

// ── STEP 3: Attach DB observability hooks ─────────────────────────────────────
attachDbObservability(sequelize);

// ── STEP 4: Start system metric polling ───────────────────────────────────────
startSystemMetrics();

// ── STEP 5: Wire health check endpoints ──────────────────────────────────────
app.use(healthRouter(sequelize));

// ── Demo model (in your real service this lives in src/db/models/) ────────────
class Temple extends Model {}
Temple.init(
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING, allowNull: false },
    city: { type: DataTypes.STRING, allowNull: false },
    active: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  { sequelize, modelName: 'Temple', tableName: 'temples' }
);

// ── Demo routes ───────────────────────────────────────────────────────────────

const templeRouter = Router();

// GET /temples — list all temples
templeRouter.get('/temples', async (req: Request, res: Response) => {
  const { city } = req.query;

  // Use trackedQuery for explicit DB tracking with model name
  const temples = await trackedQuery(
    () => Temple.findAll({ where: city ? { city } : {} }),
    'Temple',
    'findAll'
  );

  logger.info({ count: temples.length, city: city ?? 'all' }, 'Temples fetched');
  res.json({ temples, count: temples.length });
});

// POST /temples — create a temple (business event tracking demo)
templeRouter.post('/temples', async (req: Request, res: Response) => {
  const { name, city } = req.body;

  if (!name || !city) {
    res.status(400).json({ error: 'Both "name" and "city" are required' });
    return;
  }

  const temple = await trackedQuery(
    () => Temple.create({ name, city }),
    'Temple',
    'create'
  );

  // Track business event — visible in Grafana as business_events_total{event="temple_created"}
  businessEventCounter.add(1, {
    service: process.env.SERVICE_NAME ?? 'unknown',
    event: 'temple_created',
    city: city ?? 'unknown',
  });

  logger.info({ templeId: (temple as any).id, name, city }, 'Temple created');
  res.status(201).json(temple);
});

// GET /temples/slow — simulate a slow read for testing
templeRouter.get('/temples/slow', async (_req: Request, res: Response) => {
  await new Promise((resolve) => setTimeout(resolve, 600));

  const temples = await trackedQuery(
    () => Temple.findAll(),
    'Temple',
    'findAll'
  );

  res.json({ simulated_delay_ms: 600, count: temples.length });
});

// GET /temples/:id — get one temple (demos :id route normalisation)
templeRouter.get('/temples/:id', async (req: Request, res: Response) => {
  const { id } = req.params;

  const temple = await trackedQuery(
    () => Temple.findByPk(Number(id)),
    'Temple',
    'findByPk'
  );

  if (!temple) {
    res.status(404).json({ error: 'Temple not found', id });
    return;
  }

  res.json(temple);
});

// DELETE /temples/:id — simulates a slow query for demo
templeRouter.delete('/temples/:id', async (req: Request, res: Response) => {
  const { id } = req.params;

  // Simulate a slow operation (demos slow query detection)
  await new Promise((r) => setTimeout(r, 600));

  await trackedQuery(() => Temple.destroy({ where: { id: Number(id) } }), 'Temple', 'destroy');

  logger.warn({ templeId: id }, 'Temple deleted');
  res.json({ deleted: true, id });
});

// GET /error-demo — intentional 500 for testing error tracking
app.get('/error-demo', (_req: Request, res: Response) => {
  logger.error({ route: '/error-demo' }, 'Intentional error for observability testing');
  res.status(500).json({ error: 'This is a test error — check your error rate panel' });
});

app.get('/api/error', (_req: Request, res: Response) => {
  logger.error({ route: '/api/error' }, 'Intentional error for observability testing');
  res.status(500).json({ error: 'This is a test error — check your error rate panel' });
});

app.use(templeRouter);
app.use('/api', templeRouter);

// ── Error handler ─────────────────────────────────────────────────────────────
app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err, route: req.path, method: req.method }, 'Unhandled error');
  res.status(500).json({ error: 'Internal server error', message: err.message });
});

// ── Bootstrap ────────────────────────────────────────────────────────────────
async function bootstrap(): Promise<void> {
  await sequelize.sync({ force: true });

  // Seed demo data
  await Temple.bulkCreate([
    { name: 'Meenakshi Amman', city: 'Madurai' },
    { name: 'Brihadeeswara', city: 'Thanjavur' },
    { name: 'Ramanathaswamy', city: 'Rameswaram' },
  ]);

  const PORT = Number(process.env.PORT ?? 3000);
  app.listen(PORT, () => {
    logger.info({ port: PORT, service: process.env.SERVICE_NAME }, 'Server started');
    console.log(`\n🚀 Demo server running on http://localhost:${PORT}`);
    console.log(`📊 Health:  http://localhost:${PORT}/health`);
    console.log(`🏛️  Temples: http://localhost:${PORT}/temples\n`);
  });
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Bootstrap failed');
  process.exit(1);
});

export default app;
