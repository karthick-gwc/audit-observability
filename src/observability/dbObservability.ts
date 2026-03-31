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

import { Sequelize } from 'sequelize';
import { trace, context, SpanStatusCode } from '@opentelemetry/api';
import {
  dbQueryCounter,
  dbQueryDuration,
  dbRowsReturned,
} from './metrics';
import { logger } from './logger';

const SERVICE_NAME = process.env.SERVICE_NAME ?? 'unknown-service';
const SLOW_QUERY_THRESHOLD_MS = parseInt(process.env.SLOW_QUERY_THRESHOLD_MS ?? '500', 10);

// Sequelize query type → readable operation name
function normalizeOperation(type: string | undefined): string {
  const map: Record<string, string> = {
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
export function attachDbObservability(sequelize: Sequelize): void {
  // ── Before query: stamp start time onto the query options object ──
  sequelize.addHook('beforeQuery', (options: any) => {
    options.__otelStartMs = Date.now();
    options.__otelSpanContext = trace.getSpan(context.active())?.spanContext();
  });

  // ── After successful query ─────────────────────────────────────────
  sequelize.addHook('afterQuery', (options: any, query: any) => {
    const durationMs = Date.now() - (options.__otelStartMs ?? Date.now());
    const operation = normalizeOperation(options.type);
    const model: string = (options.model as any)?.name ?? 'raw';
    const rows: number = Array.isArray(query) ? query.length : 0;

    const labels = { service: SERVICE_NAME, model, operation };

    // Count this query
    dbQueryCounter.add(1, { ...labels, status: 'success' });

    // Record duration
    dbQueryDuration.record(durationMs, labels);

    // Record rows returned (for SELECT queries)
    if (operation === 'SELECT' && rows >= 0) {
      dbRowsReturned.add(rows, labels);
    }

    // Slow query alert — log for investigation
    if (durationMs > SLOW_QUERY_THRESHOLD_MS) {
      logger.warn({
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
    logger.debug({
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
  sequelize.addHook('afterQuery', function handleQueryError(options: any) {
    // This hook also fires for errors; we detect by checking options.error
    if (!options.error) return;

    const durationMs = Date.now() - (options.__otelStartMs ?? Date.now());
    const operation = normalizeOperation(options.type);
    const model: string = (options.model as any)?.name ?? 'raw';

    dbQueryCounter.add(1, {
      service: SERVICE_NAME,
      model,
      operation,
      status: 'failure',
    });

    logger.error({
      type: 'db_query_error',
      service: SERVICE_NAME,
      model,
      operation,
      duration_ms: durationMs,
      error: options.error?.message,
      trace_id: options.__otelSpanContext?.traceId,
    }, `DB ${operation} ${model} FAILED: ${options.error?.message}`);
  });

  logger.info(`[OTel] DB observability hooks attached (slow query threshold: ${SLOW_QUERY_THRESHOLD_MS}ms)`);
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
export async function trackedQuery<T>(
  fn: () => Promise<T>,
  model: string,
  operation: string
): Promise<T> {
  const start = Date.now();
  const span = trace.getSpan(context.active());

  try {
    const result = await fn();
    const duration = Date.now() - start;

    dbQueryCounter.add(1, { service: SERVICE_NAME, model, operation, status: 'success' });
    dbQueryDuration.record(duration, { service: SERVICE_NAME, model, operation });

    if (Array.isArray(result)) {
      dbRowsReturned.add(result.length, { service: SERVICE_NAME, model, operation });
    }

    logger.debug({
      type: 'db_query',
      service: SERVICE_NAME,
      model,
      operation,
      duration_ms: duration,
      trace_id: span?.spanContext().traceId,
    }, `DB ${operation} ${model} ${duration}ms`);

    return result;
  } catch (err: any) {
    const duration = Date.now() - start;
    dbQueryCounter.add(1, { service: SERVICE_NAME, model, operation, status: 'failure' });

    span?.setStatus({ code: SpanStatusCode.ERROR, message: err.message });

    logger.error({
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
