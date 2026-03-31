"use strict";
/**
 * dbObservability.ts — Sequelize query tracking hooks
 *
 * Attaches Sequelize lifecycle hooks to capture:
 *   - Query type (SELECT / INSERT / UPDATE / DELETE / UPSERT)
 *   - Model name
 *   - Duration (ms)
 *   - Success vs failure
 *   - Number of rows returned (SELECT only)
 *   - Slow query detection (logs queries > 500ms)
 *
 * Usage (after your Sequelize instance is created):
 *   import { attachDbObservability } from './observability/dbObservability';
 *   attachDbObservability(sequelizeInstance);
 *
 * Manual wrapper for specific critical queries:
 *   import { trackedQuery } from './observability/dbObservability';
 *   const result = await trackedQuery(() => Temple.findAll({...}), 'Temple', 'findAll');
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.attachDbObservability = attachDbObservability;
exports.trackedQuery = trackedQuery;
const api_1 = require("@opentelemetry/api");
const metrics_1 = require("./metrics");
const logger_1 = require("./logger");
const SERVICE_NAME = process.env.SERVICE_NAME ?? 'unknown-service';
const SLOW_QUERY_THRESHOLD_MS = parseInt(process.env.SLOW_QUERY_THRESHOLD_MS ?? '500', 10);
// Sequelize query type → readable operation name
function normalizeOperation(type) {
    const map = {
        SELECT: 'SELECT',
        INSERT: 'INSERT',
        UPDATE: 'UPDATE',
        DELETE: 'DELETE',
        UPSERT: 'UPSERT',
        BULKCREATE: 'INSERT',
        BULKDELETE: 'DELETE',
        BULKUPDATE: 'UPDATE',
        RAW: 'RAW',
    };
    return map[String(type).toUpperCase()] ?? 'UNKNOWN';
}
/**
 * Attach observability hooks to your Sequelize instance.
 * Call this once in your app startup after the DB is configured.
 */
function attachDbObservability(sequelize) {
    // ── Before query: stamp start time onto the query options object ──
    sequelize.addHook('beforeQuery', (options) => {
        options.__otelStartMs = Date.now();
        options.__otelSpanContext = api_1.trace.getSpan(api_1.context.active())?.spanContext();
    });
    // ── After successful query ─────────────────────────────────────────
    sequelize.addHook('afterQuery', (options, query) => {
        const durationMs = Date.now() - (options.__otelStartMs ?? Date.now());
        const operation = normalizeOperation(options.type);
        const model = options.model?.name ?? 'raw';
        const rows = Array.isArray(query) ? query.length : 0;
        const labels = { service: SERVICE_NAME, model, operation };
        // Count this query
        metrics_1.dbQueryCounter.add(1, { ...labels, status: 'success' });
        // Record duration
        metrics_1.dbQueryDuration.record(durationMs, labels);
        // Record rows returned (for SELECT queries)
        if (operation === 'SELECT' && rows >= 0) {
            metrics_1.dbRowsReturned.add(rows, labels);
        }
        // Slow query alert — log for investigation
        if (durationMs > SLOW_QUERY_THRESHOLD_MS) {
            logger_1.logger.warn({
                type: 'slow_query',
                service: SERVICE_NAME,
                model,
                operation,
                duration_ms: durationMs,
                threshold_ms: SLOW_QUERY_THRESHOLD_MS,
                sql: options.plain ?? options.query ?? '[hidden]',
                trace_id: options.__otelSpanContext?.traceId,
            }, `Slow query: ${model}.${operation} took ${durationMs}ms`);
        }
        // Structured DB log (debug level — not too noisy)
        logger_1.logger.debug({
            type: 'db_query',
            service: SERVICE_NAME,
            model,
            operation,
            duration_ms: durationMs,
            rows,
            trace_id: options.__otelSpanContext?.traceId,
        }, `DB ${operation} ${model} ${durationMs}ms rows=${rows}`);
    });
    // ── After failed query ────────────────────────────────────────────
    sequelize.addHook('afterQuery', function handleQueryError(options) {
        // This hook also fires for errors; we detect by checking options.error
        if (!options.error)
            return;
        const durationMs = Date.now() - (options.__otelStartMs ?? Date.now());
        const operation = normalizeOperation(options.type);
        const model = options.model?.name ?? 'raw';
        metrics_1.dbQueryCounter.add(1, {
            service: SERVICE_NAME,
            model,
            operation,
            status: 'failure',
        });
        logger_1.logger.error({
            type: 'db_query_error',
            service: SERVICE_NAME,
            model,
            operation,
            duration_ms: durationMs,
            error: options.error?.message,
            trace_id: options.__otelSpanContext?.traceId,
        }, `DB ${operation} ${model} FAILED: ${options.error?.message}`);
    });
    logger_1.logger.info(`[OTel] DB observability hooks attached (slow query threshold: ${SLOW_QUERY_THRESHOLD_MS}ms)`);
}
/**
 * Manual query wrapper — use for raw queries or when you need exact tracking.
 *
 * @example
 * const temples = await trackedQuery(
 *   () => Temple.findAll({ where: { city: 'Madurai' } }),
 *   'Temple',
 *   'findAll'
 * );
 */
async function trackedQuery(fn, model, operation) {
    const start = Date.now();
    const span = api_1.trace.getSpan(api_1.context.active());
    try {
        const result = await fn();
        const duration = Date.now() - start;
        metrics_1.dbQueryCounter.add(1, { service: SERVICE_NAME, model, operation, status: 'success' });
        metrics_1.dbQueryDuration.record(duration, { service: SERVICE_NAME, model, operation });
        if (Array.isArray(result)) {
            metrics_1.dbRowsReturned.add(result.length, { service: SERVICE_NAME, model, operation });
        }
        logger_1.logger.debug({
            type: 'db_query',
            service: SERVICE_NAME,
            model,
            operation,
            duration_ms: duration,
            trace_id: span?.spanContext().traceId,
        }, `DB ${operation} ${model} ${duration}ms`);
        return result;
    }
    catch (err) {
        const duration = Date.now() - start;
        metrics_1.dbQueryCounter.add(1, { service: SERVICE_NAME, model, operation, status: 'failure' });
        span?.setStatus({ code: api_1.SpanStatusCode.ERROR, message: err.message });
        logger_1.logger.error({
            type: 'db_query_error',
            service: SERVICE_NAME,
            model,
            operation,
            duration_ms: duration,
            error: err.message,
            trace_id: span?.spanContext().traceId,
        }, `DB ${operation} ${model} FAILED`);
        throw err;
    }
}
//# sourceMappingURL=dbObservability.js.map