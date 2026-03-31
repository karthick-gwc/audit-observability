"use strict";
/**
 * middleware.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Express middleware that automatically tracks EVERY API call.
 *
 * Records:
 *   - Request count by route/method/status
 *   - Request duration (gives P50/P95/P99 in Grafana)
 *   - Response body size
 *   - Client IP address (with X-Forwarded-For support for reverse proxies)
 *   - User agent
 *   - Trace ID header (so frontend can correlate)
 *
 * Usage in server.ts:
 *   app.use(observabilityMiddleware());
 *   // Add BEFORE all your routes, AFTER body parsers.
 * ─────────────────────────────────────────────────────────────────────────────
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.observabilityMiddleware = observabilityMiddleware;
const api_1 = require("@opentelemetry/api");
const metrics_1 = require("./metrics");
// Known bot user-agents to flag (not block, just label)
const BOT_PATTERNS = /bot|crawler|spider|scraper|curl|wget|python-requests/i;
/**
 * Extract the real client IP even behind nginx/load-balancer.
 * Priority: X-Real-IP > X-Forwarded-For (first) > socket.remoteAddress
 */
function extractClientIp(req) {
    const xRealIp = req.headers['x-real-ip'];
    if (xRealIp && typeof xRealIp === 'string')
        return xRealIp.trim();
    const xForwardedFor = req.headers['x-forwarded-for'];
    if (xForwardedFor) {
        const ips = (typeof xForwardedFor === 'string' ? xForwardedFor : xForwardedFor[0]).split(',');
        return ips[0].trim();
    }
    return req.socket?.remoteAddress ?? '0.0.0.0';
}
/**
 * Normalize a route for grouping in Grafana.
 * /users/123/orders/456 → /users/:id/orders/:id
 * Without this, each unique user ID becomes a separate time-series = cardinality explosion.
 */
function normalizeRoute(req) {
    // Express fills req.route.path with the pattern like /users/:id
    // If route is not matched yet (e.g. 404), fall back to path with IDs replaced
    if (req.route?.path) {
        return req.baseUrl + req.route.path;
    }
    // Fallback: replace numeric IDs and UUIDs in raw path
    return req.path
        .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:uuid')
        .replace(/\/\d+/g, '/:id');
}
/**
 * Main middleware factory.
 * Call once: app.use(observabilityMiddleware());
 */
function observabilityMiddleware() {
    const serviceName = process.env.SERVICE_NAME ?? 'unknown-service';
    return function trackRequest(req, res, next) {
        const startTime = process.hrtime.bigint(); // nanosecond precision
        const clientIp = extractClientIp(req);
        const userAgent = req.headers['user-agent'] ?? 'unknown';
        const isBot = BOT_PATTERNS.test(userAgent);
        // ── Attach OTel trace ID to response header ──────────────────────────────
        // Frontend can read this to link user-visible errors to exact traces in Grafana
        const activeSpan = api_1.trace.getSpan(api_1.context.active());
        if (activeSpan) {
            const traceId = activeSpan.spanContext().traceId;
            res.setHeader('X-Trace-Id', traceId);
            // Enrich the auto-instrumented span with extra attributes
            activeSpan.setAttributes({
                'client.ip': clientIp,
                'client.user_agent': userAgent,
                'client.is_bot': isBot,
                'service.name': serviceName,
            });
        }
        // ── Track IP ─────────────────────────────────────────────────────────────
        metrics_1.requestsByIpCounter.add(1, {
            ip: clientIp,
            service: serviceName,
            is_bot: String(isBot),
        });
        // ── On response finish ───────────────────────────────────────────────────
        res.on('finish', () => {
            const durationMs = Number(process.hrtime.bigint() - startTime) / 1_000_000;
            const route = normalizeRoute(req);
            const statusCode = res.statusCode;
            const statusClass = statusCode < 400 ? 'success' : statusCode < 500 ? 'client_error' : 'server_error';
            const labels = {
                service: serviceName,
                method: req.method,
                route,
                status_code: String(statusCode),
                status_class: statusClass,
                is_bot: String(isBot),
            };
            // Increment request counter
            metrics_1.apiRequestCounter.add(1, labels);
            // Record duration
            metrics_1.apiRequestDuration.record(durationMs, labels);
            // Record response size if content-length is known
            const contentLength = res.getHeader('content-length');
            if (contentLength) {
                metrics_1.apiResponseSize.record(Number(contentLength), { service: serviceName, route });
            }
            // Mark span as error if 5xx
            if (statusCode >= 500 && activeSpan) {
                activeSpan.setStatus({ code: api_1.SpanStatusCode.ERROR, message: `HTTP ${statusCode}` });
            }
        });
        next();
    };
}
//# sourceMappingURL=middleware.js.map