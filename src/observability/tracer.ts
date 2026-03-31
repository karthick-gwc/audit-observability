/**
 * tracer.ts
 * Must be the VERY FIRST import in your entry file (src/index.ts).
 * OTel patches Node internals at startup - anything imported before this
 * will not be instrumented.
 */

import { NodeSDK } from '@opentelemetry/sdk-node';
import { Resource } from '@opentelemetry/resources';
import {
  SEMRESATTRS_SERVICE_NAME,
  SEMRESATTRS_SERVICE_VERSION,
  SEMRESATTRS_DEPLOYMENT_ENVIRONMENT,
} from '@opentelemetry/semantic-conventions';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-grpc';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { credentials } from '@grpc/grpc-js';
import os from 'os';

const SERVICE_NAME: string = process.env.SERVICE_NAME ?? 'omg-demo-service';
const SERVICE_VERSION: string = process.env.npm_package_version ?? '1.0.0';
const NODE_ENV: string = process.env.NODE_ENV ?? 'development';
const collectorUrl =
  process.env.OTEL_COLLECTOR_URL ??
  `${process.env.OTEL_COLLECTOR_HOST ?? 'localhost'}:${process.env.OTEL_COLLECTOR_PORT ?? '4317'}`;
const COLLECTOR_URL = collectorUrl.replace(/^https?:\/\//, '');

console.log(`[OTel] Starting for service="${SERVICE_NAME}" env="${NODE_ENV}" collector="${COLLECTOR_URL}"`);

const resource = new Resource({
  [SEMRESATTRS_SERVICE_NAME]: SERVICE_NAME,
  [SEMRESATTRS_SERVICE_VERSION]: SERVICE_VERSION,
  [SEMRESATTRS_DEPLOYMENT_ENVIRONMENT]: NODE_ENV,
  'service.namespace': 'omg-platform',
  'host.name': os.hostname(),
});

const traceExporter = new OTLPTraceExporter({
  url: COLLECTOR_URL,
  credentials: credentials.createInsecure(),
});

const metricExporter = new OTLPMetricExporter({
  url: COLLECTOR_URL,
  credentials: credentials.createInsecure(),
});

export const otelSDK = new NodeSDK({
  resource,
  traceExporter,
  metricReader: new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: 15_000,
  })as any,
  instrumentations: [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: (req) =>
        ['/health', '/metrics', '/favicon.ico'].includes(req.url ?? ''),
      requestHook: (span, req: any) => {
        span.setAttribute('http.client_ip', req.socket?.remoteAddress ?? 'unknown');
        span.setAttribute('http.user_agent', req.headers?.['user-agent'] ?? 'unknown');
      },
    }),
    new ExpressInstrumentation({
      requestHook: (span, info) => {
        span.setAttribute('service.name', SERVICE_NAME);
        span.setAttribute('express.route', info.route ?? 'unknown');
      },
    }),
  ],
});

otelSDK.start();
console.log('[OTel] SDK started');

process.on('SIGTERM', async () => {
  try {
    await otelSDK.shutdown();
    console.log('[OTel] Shutdown complete');
  } catch (err) {
    console.error('[OTel] Shutdown error:', err);
  } finally {
    process.exit(0);
  }
});
