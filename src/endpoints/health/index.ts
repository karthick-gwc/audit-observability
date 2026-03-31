/**
 * health/index.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Health check endpoint: GET /health
 *
 * What it checks:
 *   1. Database connectivity + ping latency
 *   2. Memory usage (fail if > 90% of heap limit)
 *   3. Redis connectivity (optional)
 *
 * Response codes:
 *   200 → all checks pass (service is healthy)
 *   503 → one or more checks fail (service is degraded/down)
 *
 * Grafana alert: service_health == 0 for 1 minute → trigger PagerDuty
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Router, Request, Response } from 'express';
import { Sequelize } from 'sequelize';
import { updateHealthStatus } from '../../observability/systemMetrics';
import { logger } from '../../observability/logger';

export interface DependencyCheck {
  status: 'ok' | 'fail';
  latency_ms?: number;
  error?: string;
}

export interface HealthResponse {
  status: 'healthy' | 'degraded';
  service: string;
  version: string;
  timestamp: string;
  uptime_seconds: number;
  checks: {
    database?: DependencyCheck;
    redis?: DependencyCheck;
    memory?: DependencyCheck & { heap_used_mb: number; heap_total_mb: number };
  };
}

/**
 * Create and return the health router.
 *
 * Usage in server.ts:
 *   import { healthRouter } from './endpoints/health';
 *   app.use(healthRouter(sequelize));
 */
export function healthRouter(sequelize: Sequelize, redisClient?: any): Router {
  const router = Router();

  router.get('/health', async (req: Request, res: Response) => {
    const checks: HealthResponse['checks'] = {};

    // ── 1. Database check ─────────────────────────────────────────────────────
    const dbStart = Date.now();
    try {
      await sequelize.authenticate();
      // Also do a real query to check connection pool
      await sequelize.query('SELECT 1');
      checks.database = { status: 'ok', latency_ms: Date.now() - dbStart };
    } catch (err: any) {
      checks.database = {
        status: 'fail',
        latency_ms: Date.now() - dbStart,
        error: err.message ?? 'DB connection failed',
      };
      logger.error({ err, check: 'database' }, 'Health check: DB failed');
    }

    // ── 2. Redis check (optional) ─────────────────────────────────────────────
    if (redisClient) {
      const redisStart = Date.now();
      try {
        await redisClient.ping();
        checks.redis = { status: 'ok', latency_ms: Date.now() - redisStart };
      } catch (err: any) {
        checks.redis = {
          status: 'fail',
          latency_ms: Date.now() - redisStart,
          error: err.message ?? 'Redis connection failed',
        };
        logger.error({ err, check: 'redis' }, 'Health check: Redis failed');
      }
    }

    // ── 3. Memory check ───────────────────────────────────────────────────────
    const mem = process.memoryUsage();
    const heapUsedMb = Math.round(mem.heapUsed / 1024 / 1024);
    const heapTotalMb = Math.round(mem.heapTotal / 1024 / 1024);
    const heapPct = heapUsedMb / heapTotalMb;

    checks.memory = {
      status: heapPct < 0.9 ? 'ok' : 'fail', // fail if > 90% heap used
      heap_used_mb: heapUsedMb,
      heap_total_mb: heapTotalMb,
    };

    // ── Determine overall health ──────────────────────────────────────────────
    const allPassing = Object.values(checks).every((c) => c.status === 'ok');
    const httpStatus = allPassing ? 200 : 503;

    // Push result to OTel gauge so Grafana can alert on it
    updateHealthStatus({
      healthy: allPassing,
      dependencies: {
        database: checks.database?.status === 'ok',
        ...(checks.redis ? { redis: checks.redis.status === 'ok' } : {}),
        memory: checks.memory.status === 'ok',
      },
    });

    const body: HealthResponse = {
      status: allPassing ? 'healthy' : 'degraded',
      service: process.env.SERVICE_NAME ?? 'unknown',
      version: process.env.npm_package_version ?? '0.0.0',
      timestamp: new Date().toISOString(),
      uptime_seconds: Math.round(process.uptime()),
      checks,
    };

    logger.info(
      { status: body.status, checks: Object.keys(checks) },
      `Health check: ${body.status}`
    );

    res.status(httpStatus).json(body);
  });

  // ── Liveness probe (K8s) — just 200 if process is running ──────────────────
  router.get('/health/live', (_req: Request, res: Response) => {
    res.status(200).json({ alive: true });
  });

  // ── Readiness probe (K8s) — 200 only when DB is reachable ──────────────────
  router.get('/health/ready', async (_req: Request, res: Response) => {
    try {
      await sequelize.authenticate();
      res.status(200).json({ ready: true });
    } catch {
      res.status(503).json({ ready: false, reason: 'database_unavailable' });
    }
  });

  return router;
}
