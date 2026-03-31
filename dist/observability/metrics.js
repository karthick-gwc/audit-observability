"use strict";
/**
 * metrics.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * All custom OTel meters used across the service.
 *
 * Three metric types used here:
 *   Counter     – only goes up (requests, errors, queries)
 *   Histogram   – records distributions (latency, response size)
 *   Gauge       – current value that can go up/down (active connections, health)
 *
 * Import what you need:
 *   import { apiRequestCounter, dbQueryDuration } from './observability/metrics';
 * ─────────────────────────────────────────────────────────────────────────────
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.businessEventCounter = exports.eventLoopLagGauge = exports.memoryHeapGauge = exports.dependencyHealthGauge = exports.serviceHealthGauge = exports.blockedRequestCounter = exports.requestsByCountryCounter = exports.requestsByIpCounter = exports.dbErrorCounter = exports.dbQueryDuration = exports.dbQueryCounter = exports.apiResponseSize = exports.apiRequestDuration = exports.apiRequestCounter = exports.dbRowsReturned = void 0;
const api_1 = require("@opentelemetry/api");
// One meter per service — name shows up in Prometheus as the metric prefix
const meter = api_1.metrics.getMeter('omg-service', '1.0.0');
// ═══════════════════════════════════════════════════════════════════════════════
// API CALL METRICS
// In Grafana you can filter by: service, method, route, status_code, status_class
// ═══════════════════════════════════════════════════════════════════════════════
exports.dbRowsReturned = meter.createCounter('db_rows_returned');
/** Total API calls — counter only goes up. Use rate() in PromQL to get req/min. */
exports.apiRequestCounter = meter.createCounter('api_requests_total', {
    description: 'Total number of API requests received',
});
/**
 * API request duration histogram.
 * Gives you P50, P90, P95, P99 latency automatically via histogram_quantile().
 * Buckets are in milliseconds — tuned for web services.
 */
exports.apiRequestDuration = meter.createHistogram('api_request_duration_ms', {
    description: 'API request duration in milliseconds',
    unit: 'ms',
    advice: {
        explicitBucketBoundaries: [5, 10, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000],
    },
});
/** Size of each API response body in bytes */
exports.apiResponseSize = meter.createHistogram('api_response_size_bytes', {
    description: 'API response body size in bytes',
    unit: 'bytes',
    advice: {
        explicitBucketBoundaries: [100, 500, 1000, 5000, 10000, 50000, 100000, 500000],
    },
});
// ═══════════════════════════════════════════════════════════════════════════════
// DATABASE QUERY METRICS
// Attributes: service, model (table), operation (SELECT/INSERT/UPDATE/DELETE), status
// ═══════════════════════════════════════════════════════════════════════════════
/** Every DB query increments this — split by model and operation type */
exports.dbQueryCounter = meter.createCounter('db_queries_total', {
    description: 'Total database queries executed',
});
/**
 * How long each DB query takes.
 * P99 over 500ms = your slowest queries that need indexing.
 */
exports.dbQueryDuration = meter.createHistogram('db_query_duration_ms', {
    description: 'Database query execution duration in milliseconds',
    unit: 'ms',
    advice: {
        explicitBucketBoundaries: [1, 5, 10, 25, 50, 100, 250, 500, 1000, 3000, 10000],
    },
});
/** DB errors by type — timeout, connection refused, query syntax errors */
exports.dbErrorCounter = meter.createCounter('db_errors_total', {
    description: 'Total database errors by type',
});
// ═══════════════════════════════════════════════════════════════════════════════
// IP ADDRESS & SECURITY METRICS
// ═══════════════════════════════════════════════════════════════════════════════
/** Counts requests per IP — helps spot DDoS, bots, or heavy users */
exports.requestsByIpCounter = meter.createCounter('api_requests_by_ip_total', {
    description: 'API requests grouped by client IP address',
});
/** Counts requests by geographic country (if you add geo-IP lookup) */
exports.requestsByCountryCounter = meter.createCounter('api_requests_by_country_total', {
    description: 'API requests grouped by client country',
});
/** Blocked/suspicious IPs */
exports.blockedRequestCounter = meter.createCounter('api_blocked_requests_total', {
    description: 'Requests blocked due to rate limiting or security rules',
});
// ═══════════════════════════════════════════════════════════════════════════════
// HEALTH & SYSTEM GAUGES
// Gauges use Observable pattern — they are polled, not pushed.
// ═══════════════════════════════════════════════════════════════════════════════
/**
 * Service health gauge.
 * 1 = all checks passing. 0 = something is down.
 * Create an alert in Grafana: service_health == 0 for 1 min → PagerDuty.
 */
exports.serviceHealthGauge = meter.createObservableGauge('service_health', {
    description: 'Overall service health: 1=healthy, 0=unhealthy',
});
/** Per-dependency health: DB, Redis, etc. */
exports.dependencyHealthGauge = meter.createObservableGauge('dependency_health', {
    description: 'Health of individual dependencies: 1=up, 0=down',
});
/** Memory heap used in MB — watch for memory leaks */
exports.memoryHeapGauge = meter.createObservableGauge('process_memory_heap_mb', {
    description: 'Process heap memory used in megabytes',
});
/** Event loop lag in milliseconds — high lag = your service is overloaded */
exports.eventLoopLagGauge = meter.createObservableGauge('process_event_loop_lag_ms', {
    description: 'Node.js event loop lag in milliseconds',
});
// ═══════════════════════════════════════════════════════════════════════════════
// BUSINESS / CUSTOM METRICS (example — adapt for your domain)
// ═══════════════════════════════════════════════════════════════════════════════
/** Track specific business events: temple bookings, community posts, etc. */
exports.businessEventCounter = meter.createCounter('business_events_total', {
    description: 'Domain-specific business events (bookings, posts, signups)',
});
//# sourceMappingURL=metrics.js.map