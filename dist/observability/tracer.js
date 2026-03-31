"use strict";
/**
 * tracer.ts
 * Must be the VERY FIRST import in your entry file (src/index.ts).
 * OTel patches Node internals at startup - anything imported before this
 * will not be instrumented.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.otelSDK = void 0;
const sdk_node_1 = require("@opentelemetry/sdk-node");
const resources_1 = require("@opentelemetry/resources");
const semantic_conventions_1 = require("@opentelemetry/semantic-conventions");
const exporter_trace_otlp_grpc_1 = require("@opentelemetry/exporter-trace-otlp-grpc");
const exporter_metrics_otlp_grpc_1 = require("@opentelemetry/exporter-metrics-otlp-grpc");
const sdk_metrics_1 = require("@opentelemetry/sdk-metrics");
const instrumentation_http_1 = require("@opentelemetry/instrumentation-http");
const instrumentation_express_1 = require("@opentelemetry/instrumentation-express");
const grpc_js_1 = require("@grpc/grpc-js");
const os_1 = __importDefault(require("os"));
const SERVICE_NAME = process.env.SERVICE_NAME ?? 'omg-demo-service';
const SERVICE_VERSION = process.env.npm_package_version ?? '1.0.0';
const NODE_ENV = process.env.NODE_ENV ?? 'development';
const collectorUrl = process.env.OTEL_COLLECTOR_URL ??
    `${process.env.OTEL_COLLECTOR_HOST ?? 'localhost'}:${process.env.OTEL_COLLECTOR_PORT ?? '4317'}`;
const COLLECTOR_URL = collectorUrl.replace(/^https?:\/\//, '');
console.log(`[OTel] Starting for service="${SERVICE_NAME}" env="${NODE_ENV}" collector="${COLLECTOR_URL}"`);
const resource = new resources_1.Resource({
    [semantic_conventions_1.SEMRESATTRS_SERVICE_NAME]: SERVICE_NAME,
    [semantic_conventions_1.SEMRESATTRS_SERVICE_VERSION]: SERVICE_VERSION,
    [semantic_conventions_1.SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: NODE_ENV,
    'service.namespace': 'omg-platform',
    'host.name': os_1.default.hostname(),
});
const traceExporter = new exporter_trace_otlp_grpc_1.OTLPTraceExporter({
    url: COLLECTOR_URL,
    credentials: grpc_js_1.credentials.createInsecure(),
});
const metricExporter = new exporter_metrics_otlp_grpc_1.OTLPMetricExporter({
    url: COLLECTOR_URL,
    credentials: grpc_js_1.credentials.createInsecure(),
});
exports.otelSDK = new sdk_node_1.NodeSDK({
    resource,
    traceExporter,
    metricReader: new sdk_metrics_1.PeriodicExportingMetricReader({
        exporter: metricExporter,
        exportIntervalMillis: 15_000,
    }),
    instrumentations: [
        new instrumentation_http_1.HttpInstrumentation({
            ignoreIncomingRequestHook: (req) => ['/health', '/metrics', '/favicon.ico'].includes(req.url ?? ''),
            requestHook: (span, req) => {
                span.setAttribute('http.client_ip', req.socket?.remoteAddress ?? 'unknown');
                span.setAttribute('http.user_agent', req.headers?.['user-agent'] ?? 'unknown');
            },
        }),
        new instrumentation_express_1.ExpressInstrumentation({
            requestHook: (span, info) => {
                span.setAttribute('service.name', SERVICE_NAME);
                span.setAttribute('express.route', info.route ?? 'unknown');
            },
        }),
    ],
});
exports.otelSDK.start();
console.log('[OTel] SDK started');
process.on('SIGTERM', async () => {
    try {
        await exports.otelSDK.shutdown();
        console.log('[OTel] Shutdown complete');
    }
    catch (err) {
        console.error('[OTel] Shutdown error:', err);
    }
    finally {
        process.exit(0);
    }
});
//# sourceMappingURL=tracer.js.map