/**
 * logger.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Structured JSON logger that automatically injects the active OpenTelemetry
 * traceId and spanId into every log line.
 *
 * WHY THIS MATTERS:
 *   When you see an error in Grafana Loki (log panel), you can click the
 *   traceId and jump directly to the matching trace in Grafana Tempo.
 *   This is the "Logs → Traces" correlation feature.
 *
 * Output format (each line is valid JSON — Loki ingests this directly):
 *   {
 *     "level": "info",
 *     "time": 1710000000000,
 *     "service": "omg-temple-service",
 *     "env": "production",
 *     "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
 *     "spanId": "00f067aa0ba902b7",
 *     "msg": "Temple booking created",
 *     "userId": "u123",
 *     "templeId": "t456"
 *   }
 *
 * Usage:
 *   import { logger } from './observability/logger';
 *   logger.info({ userId, action: 'book' }, 'Booking created');
 *   logger.error({ err, query }, 'DB query failed');
 *   logger.warn({ ip, route }, 'Rate limit approaching');
 * ─────────────────────────────────────────────────────────────────────────────
 */

import pino from 'pino';
import { trace, context } from '@opentelemetry/api';

/**
 * Read the current active OTel span and return trace/span IDs.
 * Returns empty object if no active span (e.g. background jobs, startup code).
 */
function getTraceContext(): { traceId?: string; spanId?: string } {
  const span = trace.getSpan(context.active());
  if (!span) return {};

  const ctx = span.spanContext();
  // OTel traceId is 32 hex chars, spanId is 16 hex chars
  return {
    traceId: ctx.traceId,
    spanId: ctx.spanId,
  };
}

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',

  // Base fields on every log line
  base: {
    service: process.env.SERVICE_NAME ?? 'unknown',
    env: process.env.NODE_ENV ?? 'development',
    pid: process.pid,
  },

  // Inject trace context into every log entry automatically
  formatters: {
    log(obj: Record<string, unknown>): Record<string, unknown> {
      return { ...obj, ...getTraceContext() };
    },

    // Use 'level' as string not number for Grafana Loki compatibility
    level(label: string): Record<string, unknown> {
      return { level: label };
    },
  },

  // ISO timestamp for readability
  timestamp: pino.stdTimeFunctions.isoTime,

  // In development, pretty-print; in production, raw JSON
  transport:
    process.env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss.l' } }
      : undefined,
});

/**
 * Child logger with extra default fields — use per-module or per-request.
 * logger.child({ module: 'temple' }) gives every log from that module a "module" field.
 */
export function createChildLogger(fields: Record<string, unknown>): pino.Logger {
  return logger.child(fields);
}

export default logger;
