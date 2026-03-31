# OMG Services — OpenTelemetry + Grafana Observability

Full observability setup for all `omg-*` services built on the node-server-template.
Tracks: API calls, DB queries, IP addresses, health, traces, logs — all in Grafana.

---

## What Gets Tracked Automatically

| Signal | What | Grafana Panel |
|--------|------|---------------|
| API counter | Every request: service, method, route, status, IP | Requests/min, Error rate |
| API latency | P50 / P95 / P99 per route | Latency histogram |
| IP tracking | Which IPs are calling which endpoints | Top IPs table |
| DB queries | Model, operation, success/fail, duration | DB query duration P99 |
| Slow queries | Any query > 500ms → WARN log | Slow query log panel |
| Health check | DB reachable, memory usage | Service health status |
| Traces | Full request lifecycle across services | Tempo trace view |
| Logs | Structured JSON, auto-linked to traces | Loki log panel |
| Memory | Heap used / RSS / heap total | Process memory graph |
| In-flight | Active requests right now | Active requests gauge |

---

## Project File Structure

```
your-service/
├── src/
│   ├── observability/
│   │   ├── tracer.ts          ← OTel SDK bootstrap (import FIRST)
│   │   ├── metrics.ts         ← All custom metric instruments
│   │   ├── middleware.ts      ← Express middleware (API + IP tracking)
│   │   ├── dbObservability.ts ← Sequelize hooks (DB query tracking)
│   │   ├── logger.ts          ← Pino logger with trace correlation
│   │   └── index.ts           ← Barrel export
│   ├── endpoints/
│   │   └── health/
│   │       └── index.ts       ← /health /health/live /health/ready
│   └── server.ts              ← Wiring example
├── infra/
│   ├── otel-collector-config.yaml
│   ├── prometheus.yml
│   ├── tempo.yaml
│   ├── promtail-config.yaml
│   └── grafana/
│       ├── provisioning/
│       │   ├── datasources/datasources.yaml
│       │   └── dashboards/dashboards.yaml
│       └── dashboards/
│           └── omg-services.json    ← Pre-built dashboard
├── test/
│   └── otel-test.js           ← Verification test script
├── docker-compose.observability.yml
├── .env.example
└── package.json
```

---

## Step-by-Step Setup

### Step 1 — Install NPM Packages

In your service repo (each omg-* service):

```bash
npm install \
  pino pino-pretty \
  @opentelemetry/api \
  @opentelemetry/sdk-node \
  @opentelemetry/sdk-metrics \
  @opentelemetry/sdk-trace-base \
  @opentelemetry/resources \
  @opentelemetry/semantic-conventions \
  @opentelemetry/exporter-trace-otlp-grpc \
  @opentelemetry/exporter-metrics-otlp-grpc \
  @opentelemetry/instrumentation-http \
  @opentelemetry/instrumentation-express \
  @opentelemetry/instrumentation-mysql2 \
  opentelemetry-instrumentation-sequelize \
  @grpc/grpc-js
```

### Step 2 — Copy Observability Files

Copy the entire `src/observability/` folder into your service's `src/` directory.
Copy `src/endpoints/health/index.ts` into your `src/endpoints/health/`.

### Step 3 — Wire Into Your Entry Point

Open `src/index.ts` or `src/server.ts` and make these changes:

```typescript
// ⚠️  THIS MUST BE THE VERY FIRST LINE — before all other imports
import './observability/tracer';

// then your other imports...
import express from 'express';
import { observabilityMiddleware } from './observability/middleware';
import { attachDbObservability } from './observability/dbObservability';
import { healthRouter } from './endpoints/health';

const app = express();
app.use(express.json());

// ① Attach observability middleware BEFORE all routes
app.use(observabilityMiddleware());

// ② Add health check routes
app.use(healthRouter(sequelize));  // pass your Sequelize instance

// ... your existing routes here ...

// ③ After Sequelize is initialized, attach DB hooks
async function start() {
  await sequelize.authenticate();
  attachDbObservability(sequelize);  // ← add this line
  app.listen(PORT);
}
```

### Step 4 — Set Environment Variables

Copy `.env.example` to `.env` and update:

```bash
cp .env.example .env
```

Minimum required:
```
SERVICE_NAME=omg-temple-service    # unique per service!
OTEL_COLLECTOR_URL=http://localhost:4317
LOG_LEVEL=info
```

### Step 5 — Start the Observability Stack

```bash
# First time: pull all images
docker-compose -f docker-compose.observability.yml pull

# Start infrastructure only (without your app)
docker-compose -f docker-compose.observability.yml up -d otel-collector prometheus tempo loki promtail grafana

# Verify everything started
docker-compose -f docker-compose.observability.yml ps
```

Wait ~10 seconds for all services to be ready.

### Step 6 — Start Your App

```bash
# Development
npm run dev

# Or start the full stack including app
docker-compose -f docker-compose.observability.yml up -d
```

### Step 7 — Run the Verification Test

```bash
node test/otel-test.js
```

Expected output:
```
━━━ 1. App Health Check ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✅  Health OK — DB latency: 2ms
  ✅  Liveness probe OK
  ✅  Readiness probe OK

━━━ 2. API Request Tracking ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✅  5x GET /api/temples fired
  ✅  POST /api/temples → 201 Created
  ✅  400 error tracked correctly
  ✅  404 error tracked correctly
  ✅  500 error tracked correctly
  ✅  X-Trace-Id header present: 4bf92f3577b34da6a3ce929d0e0e4736

━━━ 4. Prometheus Metrics ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  ✅  api_requests_total found — 8 series
  ✅  db_queries_total found — 4 series
  ✅  api_request_duration_ms histogram found
  ✅  api_requests_by_ip_total found
  ✅  service_health gauge found
```

---

## Grafana — What Each Dashboard Panel Shows

### Row 1: Stat Panels (the "scoreboard")

| Panel | Metric | Formula | Alert Threshold |
|-------|--------|---------|-----------------|
| API Requests/min | Total throughput | `sum(rate(api_requests_total[5m]))` | — |
| Error Rate % | % of 4xx+5xx | errors / total × 100 | > 1% = orange, > 5% = red |
| P95 Latency | 95th percentile ms | histogram_quantile(0.95, ...) | > 300ms = orange |
| DB Queries/min | Total DB throughput | `sum(rate(db_queries_total[5m]))` | — |
| DB Failures | Failed queries/min | status="failure" series | > 0.1 = red |
| Service Health | 1=up, 0=down | `service_health` gauge | == 0 = red |

### Row 2: Time Series Graphs

**API Requests Over Time** — one line per service. Spot if omg-temple-service suddenly gets 10× more traffic than usual.

**API Latency P50/P95/P99** — three lines per service. The gap between P50 and P99 tells you how consistent your response times are. A big gap = high variance = some requests taking much longer.

### Row 3: Distribution Panels

**API Requests by Route** — horizontal bar chart. Shows which endpoints are called most. Use this to decide where to add caching.

**Slowest Endpoints (P95 ms)** — table sorted by latency. `POST /temple/book` showing 842ms means that endpoint needs optimization.

**Top IPs (24h)** — table of client IPs. Useful for:
- Detecting bot/scraper traffic
- Identifying which clients send the most load
- Security audits

### Row 4: DB Panels

**DB Query Duration P50/P95** — per model+operation. If `Temple.SELECT` P95 spikes to 2s, your temple query needs an index.

**DB by Operation type (pie chart)** — shows SELECT vs INSERT vs UPDATE ratio. 90% SELECT = read-heavy service, consider read replicas.

**DB Success vs Failure (pie chart)** — any red slice means queries are failing. Drill down with: `sum(rate(db_queries_total{status="failure"}[5m])) by (model)`

### Row 5: Infrastructure

**Process Memory** — heap usage over time. A steadily climbing line = memory leak.

**Active In-flight Requests** — current concurrency. Spikes here during high load tell you if you need to scale.

### Row 6: Error Logs Panel

Live feed of WARN + ERROR logs from Loki. Each log line with a `trace_id` field has a clickable link that opens the full trace in Tempo.

---

## Grafana Explore — Key Queries

### Prometheus (Metrics)
```promql
# Requests per service per minute
sum(rate(api_requests_total[5m])) by (service)

# Error rate per service
100 * sum(rate(api_requests_total{status_class="error"}[5m])) by (service)
/
sum(rate(api_requests_total[5m])) by (service)

# Slowest routes (P99)
topk(10, histogram_quantile(0.99,
  sum(rate(api_request_duration_ms_bucket[5m])) by (service, route, le)
))

# Top IPs last 24 hours
topk(20, sum(increase(api_requests_by_ip_total[24h])) by (ip, service))

# DB query success rate per model
sum(rate(db_queries_total{status="success"}[5m])) by (model, operation)
/
sum(rate(db_queries_total[5m])) by (model, operation)

# Services that are DOWN
service_health == 0
```

### Tempo (Traces — TraceQL)
```
# All traces for a service
{ .service.name = "omg-temple-service" }

# Slow requests only (> 500ms)
{ .service.name = "omg-temple-service" && duration > 500ms }

# Failed requests only
{ .service.name = "omg-temple-service" && status = error }

# Specific route
{ .http.route = "/api/temples/:id" }

# All DB spans slower than 200ms
{ .db.system = "mysql" && duration > 200ms }

# Find a specific request by trace ID
{ rootName = "GET /api/temples" } | select(span:duration)
```

### Loki (Logs — LogQL)
```logql
# All logs from a service
{service_name="omg-temple-service"} | json

# Error logs only
{service_name="omg-temple-service"} | json | level="error"

# Slow requests (> 500ms)
{service_name="omg-temple-service"} | json | duration_ms > 500

# DB errors
{service_name="omg-temple-service"} | json | type="db_query_error"

# Slow queries
{service_name="omg-temple-service"} | json | type="slow_query"

# Find logs for a specific trace ID
{service_name="omg-temple-service"} | json | trace_id="abc123..."

# Request log by IP
{service_name="omg-temple-service"} | json | ip="192.168.1.100"

# All errors across all services
{service_name=~"omg-.*"} | json | level="error"
```

---

## Per-Service Setup (Each omg-* service)

The only thing that changes per service is `SERVICE_NAME` in `.env`:

```
# omg-temple-service:
SERVICE_NAME=omg-temple-service

# omg-community-service:
SERVICE_NAME=omg-community-service

# omg-user-service:
SERVICE_NAME=omg-user-service
```

Grafana's `$service` dropdown auto-populates from the metric labels, so all
services appear automatically without any dashboard changes.

---

## Troubleshooting

### Metrics not appearing in Prometheus

```bash
# Check OTel Collector received data
docker logs otel-collector | tail -50

# Check collector's Prometheus exposition endpoint directly
curl http://localhost:8889/metrics | grep api_requests

# Check Prometheus scrape status
# → http://localhost:9090/targets — look for otel-collector, should be UP
```

### Traces not appearing in Tempo

```bash
# Check Tempo is ready
curl http://localhost:3200/ready

# Check collector is forwarding traces
docker logs otel-collector | grep tempo
```

### Logs not appearing in Loki

```bash
# Check Loki is ready
curl http://localhost:3100/ready

# Check Promtail is running
docker logs promtail | tail -20

# Verify your app logs are JSON format (required for Loki parsing)
npm run dev 2>&1 | head -5
# Should show: {"level":"info","service":"omg-demo-service",...}
```

### X-Trace-Id missing from responses

The tracer must be imported before Express. Check that `src/server.ts` starts with:
```typescript
import './observability/tracer';  // ← must be line 1
```

If using Babel + `@babel/register`, imports are hoisted — use `require()` instead:
```typescript
require('./observability/tracer');  // safe with Babel
```

---

## Quick Commands Reference

```bash
# Start infra stack
docker-compose -f docker-compose.observability.yml up -d

# Stop infra stack
docker-compose -f docker-compose.observability.yml down

# View OTel Collector logs (to debug metric/trace flow)
docker logs otel-collector -f

# Run verification test
node test/otel-test.js

# Open Grafana
open http://localhost:3000

# Prometheus query UI
open http://localhost:9090

# Direct health check
curl http://localhost:3001/health | jq
```
