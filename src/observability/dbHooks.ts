/**
 * dbHooks.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Sequelize hooks that record detailed DB metrics for every query.
 *
 * What it tracks:
 *   - Total queries by model (table) + operation (SELECT/INSERT/UPDATE/DELETE)
 *   - Query duration — P95 tells you which queries need indexes
 *   - Failed queries by error type
 *   - Slow queries (> threshold) flagged with a custom span event
 *
 * Usage:
 *   import { attachDbObservability } from './observability/dbHooks';
 *   attachDbObservability(sequelizeInstance);
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Sequelize } from 'sequelize';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { dbQueryCounter, dbQueryDuration, dbErrorCounter } from './metrics';

// Queries slower than this get flagged with a WARNING event in the trace
const SLOW_QUERY_THRESHOLD_MS = 500;

// sequelize-typescript hook options types are loose — use any for compatibility
type QueryOptions = Record<string, any>;

/**
 * Attach observability hooks to a Sequelize instance.
 * Call this once after sequelize is initialised.
 */
export function attachDbObservability(sequelize: Sequelize): void {
  const serviceName = process.env.SERVICE_NAME ?? 'unknown-service';

  // ── beforeQuery: stamp the start time on the options object ─────────────────
  // Sequelize passes the same options object to before+after hooks,
  // so we piggyback the timestamp on it.
  sequelize.addHook('beforeQuery', (options: QueryOptions) => {
    options._otelStartNs = process.hrtime.bigint();
  });

  // ── afterQuery: record duration and increment counters ───────────────────────
  sequelize.addHook('afterQuery', (options: QueryOptions) => {
    const startNs: bigint = options._otelStartNs ?? process.hrtime.bigint();
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;

    // Sequelize sets options.type to 'SELECT', 'INSERT', etc.
    const operation: string = options.type ?? 'UNKNOWN';
    // Model name is the table — undefined for raw queries
    const model: string = (options.model as any)?.name ?? 'raw';

    const labels = {
      service: serviceName,
      model,
      operation,
      status: 'success',
    };

    dbQueryCounter.add(1, labels);
    dbQueryDuration.record(durationMs, { service: serviceName, model, operation });

    // Flag slow queries with a span event — visible in Grafana Tempo
    if (durationMs > SLOW_QUERY_THRESHOLD_MS) {
      const span = trace.getActiveSpan();
      if (span) {
        span.addEvent('slow_query_detected', {
          'db.model': model,
          'db.operation': operation,
          'db.duration_ms': durationMs,
          'db.threshold_ms': SLOW_QUERY_THRESHOLD_MS,
        });
      }
    }
  });

  // ── afterBulkSync: track migration/sync health ────────────────────────────
  sequelize.addHook('afterBulkSync', () => {
    console.log('[DB] Bulk sync completed');
  });

  console.log(`[OTel] DB observability hooks attached for service: ${serviceName}`);
}

/**
 * trackedQuery — wrap individual queries when you need exact per-query tracking.
 *
 * Useful for complex raw queries or stored procedures where Sequelize hooks
 * don't give you enough granularity.
 *
 * Usage:
 *   const temples = await trackedQuery(
 *     () => Temple.findAll({ where: { cityId } }),
 *     'Temple', 'findAll'
 *   );
 */
export async function trackedQuery<T>(
  fn: () => Promise<T>,
  model: string,
  operation: string
): Promise<T> {
  const serviceName = process.env.SERVICE_NAME ?? 'unknown-service';
  const startNs = process.hrtime.bigint();

  try {
    const result = await fn();
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;

    dbQueryCounter.add(1, { service: serviceName, model, operation, status: 'success' });
    dbQueryDuration.record(durationMs, { service: serviceName, model, operation });

    return result;
  } catch (err: any) {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    const errorType: string = err?.name ?? err?.code ?? 'UnknownError';

    dbQueryCounter.add(1, { service: serviceName, model, operation, status: 'failure' });
    dbQueryDuration.record(durationMs, { service: serviceName, model, operation });
    dbErrorCounter.add(1, { service: serviceName, model, operation, error_type: errorType });

    // Mark the active span as error with DB details
    const span = trace.getActiveSpan();
    if (span) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      span.recordException(err);
      span.setAttributes({
        'db.error.type': errorType,
        'db.error.message': err.message,
        'db.model': model,
        'db.operation': operation,
      });
    }

    throw err;
  }
}
