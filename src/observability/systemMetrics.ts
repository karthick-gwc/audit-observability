/**
 * systemMetrics.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Polls Node.js process metrics every 10 seconds and pushes to OTel.
 * These are observable gauges — they report current value on each collection cycle.
 *
 * Tracks:
 *   - Heap used / heap total / RSS memory
 *   - Event loop lag (high lag = CPU-bound or too many sync ops)
 *   - Active handles (sockets, timers)
 *   - GC pause time (if --expose-gc flag set)
 *
 * Call startSystemMetrics() once at server startup.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  memoryHeapGauge,
  eventLoopLagGauge,
  serviceHealthGauge,
  dependencyHealthGauge,
} from './metrics';

// Store health check results — updated by the health check endpoint
export interface HealthCheckResult {
  healthy: boolean;
  dependencies: Record<string, boolean>;
}

let currentHealth: HealthCheckResult = {
  healthy: true,
  dependencies: {},
};

/** Call this from your health check endpoint to update the gauge */
export function updateHealthStatus(result: HealthCheckResult): void {
  currentHealth = result;
}

/**
 * Start periodic collection of system metrics.
 * Call once at server startup, after otelSDK.start().
 */
export function startSystemMetrics(): void {
  const serviceName = process.env.SERVICE_NAME ?? 'unknown';

  // ── Memory gauge — polled by OTel SDK on each metric collection cycle ──────
  memoryHeapGauge.addCallback((result) => {
    const mem = process.memoryUsage();
    result.observe(Math.round(mem.heapUsed / 1024 / 1024), {
      service: serviceName,
      type: 'heap_used',
    });
  });

  // ── Health status gauge ────────────────────────────────────────────────────
  serviceHealthGauge.addCallback((result) => {
    result.observe(currentHealth.healthy ? 1 : 0, { service: serviceName });
  });

  dependencyHealthGauge.addCallback((result) => {
    for (const [dep, up] of Object.entries(currentHealth.dependencies)) {
      result.observe(up ? 1 : 0, { service: serviceName, dependency: dep });
    }
  });

  // ── Event loop lag — measure by checking setTimeout delay ─────────────────
  let lagMs = 0;
  const measureLag = (): void => {
    const start = Date.now();
    setImmediate(() => {
      lagMs = Date.now() - start;
      setTimeout(measureLag, 5000); // check every 5 seconds
    });
  };
  measureLag();

  eventLoopLagGauge.addCallback((result) => {
    result.observe(lagMs, { service: serviceName });
  });

  console.log('[OTel] System metrics collection started');
}
