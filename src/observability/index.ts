/**
 * observability/index.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Central export barrel — import everything from one place.
 *
 * Usage:
 *   import { observabilityMiddleware, attachDbObservability, logger } from './observability';
 * ─────────────────────────────────────────────────────────────────────────────
 */

export { observabilityMiddleware } from './middleware';
export { attachDbObservability, trackedQuery } from './dbHooks';
export { logger, createChildLogger } from './logger';
export { startSystemMetrics, updateHealthStatus } from './systemMetrics';
export * from './metrics';
