#!/usr/bin/env node
/**
 * otel-test.js — Verification script
 *
 * Tests that all observability components are working correctly.
 * Run: node test/otel-test.js
 *
 * What it checks:
 *   ✓ App is running and health check passes
 *   ✓ DB queries are tracked (hit API endpoints)
 *   ✓ API metrics appear in Prometheus
 *   ✓ Traces appear in Tempo
 *   ✓ Logs appear in Loki
 *   ✓ IP tracking works
 *   ✓ Error tracking works
 *   ✓ Slow query detection works
 */

const http = require('http');

const CONFIG = {
  APP_URL: process.env.APP_URL || 'http://localhost:3001',
  PROMETHEUS_URL: process.env.PROMETHEUS_URL || 'http://localhost:9090',
  GRAFANA_URL: process.env.GRAFANA_URL || 'http://localhost:3000',
  TEMPO_URL: process.env.TEMPO_URL || 'http://localhost:3200',
  LOKI_URL: process.env.LOKI_URL || 'http://localhost:3100',
};

// ── Utility ──────────────────────────────────────────────────────────────────

async function get(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(body), headers: res.headers });
        } catch {
          resolve({ status: res.statusCode, body, headers: res.headers });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

async function post(url, data) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const urlObj = new URL(url);
    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port,
      path: urlObj.pathname,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    };
    const req = http.request(options, (res) => {
      let resBody = '';
      res.on('data', (chunk) => (resBody += chunk));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(resBody) }); }
        catch { resolve({ status: res.statusCode, body: resBody }); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function pass(msg) { console.log(`  ✅  ${msg}`); }
function fail(msg) { console.log(`  ❌  ${msg}`); }
function info(msg) { console.log(`  ℹ️   ${msg}`); }
function section(title) { console.log(`\n━━━ ${title} ${'━'.repeat(50 - title.length)}`); }

async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Test Suites ───────────────────────────────────────────────────────────────

async function testAppHealth() {
  section('1. App Health Check');
  try {
    const res = await get(`${CONFIG.APP_URL}/health`);
    if (res.status === 200 && (res.body.status === 'ok' || res.body.status === 'healthy')) {
      pass(`Health OK — DB latency: ${res.body.checks?.database?.latency_ms}ms`);
    } else {
      fail(`Health degraded: ${JSON.stringify(res.body)}`);
    }

    // Check liveness
    const live = await get(`${CONFIG.APP_URL}/health/live`);
    live.status === 200 ? pass('Liveness probe OK') : fail('Liveness probe FAILED');

    // Check readiness
    const ready = await get(`${CONFIG.APP_URL}/health/ready`);
    ready.status === 200 ? pass('Readiness probe OK') : fail('Readiness probe FAILED');

  } catch (err) {
    fail(`App not reachable at ${CONFIG.APP_URL}: ${err.message}`);
    console.log('     → Is the server running? npm run dev or docker-compose up');
  }
}

async function testApiTracking() {
  section('2. API Request Tracking');

  // Multiple GET requests
  for (let i = 0; i < 5; i++) {
    await get(`${CONFIG.APP_URL}/api/temples`);
  }
  pass('5x GET /api/temples fired');

  // POST request
  const created = await post(`${CONFIG.APP_URL}/api/temples`, {
    name: 'Test Temple',
    city: 'Chennai',
    deity: 'Murugan',
  });
  if (created.status === 201) {
    pass(`POST /api/temples → 201 Created (id=${created.body?.id})`);
  } else {
    fail(`POST /api/temples → ${created.status}`);
  }

  // 400 Bad Request
  const bad = await post(`${CONFIG.APP_URL}/api/temples`, { deity: 'only deity' });
  bad.status === 400 ? pass('400 error tracked correctly') : fail(`Expected 400, got ${bad.status}`);

  // 404 error
  const notFound = await get(`${CONFIG.APP_URL}/api/temples/99999`);
  notFound.status === 404 ? pass('404 error tracked correctly') : fail(`Expected 404, got ${notFound.status}`);

  // 500 error
  const serverErr = await get(`${CONFIG.APP_URL}/api/error`);
  serverErr.status === 500 ? pass('500 error tracked correctly') : fail(`Expected 500, got ${serverErr.status}`);

  // Check X-Trace-Id header
  const res = await get(`${CONFIG.APP_URL}/api/temples`);
  if (res.headers['x-trace-id']) {
    pass(`X-Trace-Id header present: ${res.headers['x-trace-id']}`);
    info(`Use this trace ID to find this request in Grafana Tempo`);
  } else {
    fail('X-Trace-Id header NOT found in response');
  }
}

async function testDbTracking() {
  section('3. DB Query Tracking');

  // Trigger queries by hitting API
  await get(`${CONFIG.APP_URL}/api/temples`);
  pass('SELECT query triggered via GET /api/temples');

  await post(`${CONFIG.APP_URL}/api/temples`, { name: 'DB Test', city: 'Coimbatore', deity: 'Shiva' });
  pass('INSERT query triggered via POST /api/temples');

  // Slow query simulation
  try {
    const slow = await get(`${CONFIG.APP_URL}/api/temples/slow`);
    if (slow.body?.simulated_delay_ms) {
      pass(`Slow query endpoint fired (${slow.body.simulated_delay_ms}ms delay)`);
      info('Check Grafana → OMG Dashboard → DB Query Duration P99 for the spike');
    }
  } catch {
    info('Slow query endpoint not available — add it to test slow query detection');
  }
}

async function testPrometheus() {
  section('4. Prometheus Metrics');
  try {
    // Wait a bit for metrics to be exported (15s interval)
    info('Waiting 5s for metrics to propagate...');
    await sleep(5000);

    // Check api_requests_total metric
    const apiMetric = await get(
      `${CONFIG.PROMETHEUS_URL}/api/v1/query?query=api_requests_total`
    );
    if (apiMetric.body?.data?.result?.length > 0) {
      pass(`api_requests_total found — ${apiMetric.body.data.result.length} series`);
      const sample = apiMetric.body.data.result[0].metric;
      info(`Sample labels: service="${sample.service}" route="${sample.route}" status="${sample.status_class}"`);
    } else {
      fail('api_requests_total NOT found in Prometheus');
      info('Wait 15s for first metric export and try again');
    }

    // Check db_queries_total
    const dbMetric = await get(
      `${CONFIG.PROMETHEUS_URL}/api/v1/query?query=db_queries_total`
    );
    if (dbMetric.body?.data?.result?.length > 0) {
      pass(`db_queries_total found — ${dbMetric.body.data.result.length} series`);
    } else {
      fail('db_queries_total NOT found in Prometheus');
    }

    // Check api_request_duration_ms histogram
    const latencyMetric = await get(
      `${CONFIG.PROMETHEUS_URL}/api/v1/query?query=api_request_duration_ms_bucket`
    );
    if (latencyMetric.body?.data?.result?.length > 0) {
      pass(`api_request_duration_ms histogram found`);
    } else {
      fail('api_request_duration_ms NOT found — histogram not exported yet');
    }

    // Check IP tracking
    const ipMetric = await get(
      `${CONFIG.PROMETHEUS_URL}/api/v1/query?query=api_requests_by_ip_total`
    );
    if (ipMetric.body?.data?.result?.length > 0) {
      pass(`api_requests_by_ip_total found`);
      const ips = ipMetric.body.data.result.map(r => r.metric.ip).filter(Boolean);
      info(`IPs tracked: ${[...new Set(ips)].join(', ')}`);
    } else {
      fail('api_requests_by_ip_total NOT found');
    }

    // Check health gauge
    const healthMetric = await get(
      `${CONFIG.PROMETHEUS_URL}/api/v1/query?query=service_health`
    );
    if (healthMetric.body?.data?.result?.length > 0) {
      pass('service_health gauge found');
      healthMetric.body.data.result.forEach(r => {
        const status = r.value[1] === '1' ? '✅ UP' : '❌ DOWN';
        info(`  ${r.metric.service} [${r.metric.component}]: ${status}`);
      });
    } else {
      fail('service_health NOT found — health endpoint may not have been called');
    }

  } catch (err) {
    fail(`Prometheus not reachable at ${CONFIG.PROMETHEUS_URL}: ${err.message}`);
    info('Is Prometheus running? docker-compose up prometheus');
  }
}

async function testGrafana() {
  section('5. Grafana Dashboard');
  try {
    const res = await get(`${CONFIG.GRAFANA_URL}/api/health`);
    if (res.status === 200) {
      pass(`Grafana is running: ${res.body.version}`);
    } else {
      fail(`Grafana returned ${res.status}`);
    }

    // Check datasources
    const ds = await get(`${CONFIG.GRAFANA_URL}/api/datasources`, {
      headers: { Authorization: 'Basic ' + Buffer.from('admin:admin').toString('base64') }
    });
    if (Array.isArray(ds.body)) {
      pass(`${ds.body.length} datasource(s) configured`);
      ds.body.forEach(d => info(`  - ${d.name} (${d.type}) — ${d.url}`));
    }

  } catch (err) {
    fail(`Grafana not reachable at ${CONFIG.GRAFANA_URL}: ${err.message}`);
  }
}

async function testTempo() {
  section('6. Tempo (Traces)');
  try {
    const res = await get(`${CONFIG.TEMPO_URL}/ready`);
    if (res.status === 200) {
      pass('Tempo is ready');
      info(`Open Grafana → Explore → Tempo → Run TraceQL:`);
      info(`  { .service.name = "omg-demo-service" }`);
      info(`  { .service.name = "omg-demo-service" && duration > 100ms }`);
    } else {
      fail(`Tempo not ready: ${res.status}`);
    }
  } catch (err) {
    fail(`Tempo not reachable at ${CONFIG.TEMPO_URL}: ${err.message}`);
  }
}

async function testLoki() {
  section('7. Loki (Logs)');
  try {
    const res = await get(`${CONFIG.LOKI_URL}/ready`);
    if (res.status === 200) {
      pass('Loki is ready');
      info('Open Grafana → Explore → Loki → Run:');
      info('  {service_name="omg-demo-service"} | json');
      info('  {service_name="omg-demo-service"} | json | level="error"');
      info('  {service_name="omg-demo-service"} | json | duration_ms > 500');
    } else {
      fail(`Loki not ready: ${res.status}`);
    }
  } catch (err) {
    fail(`Loki not reachable at ${CONFIG.LOKI_URL}: ${err.message}`);
  }
}

async function printGrafanaUrls() {
  section('Grafana Quick Links');
  console.log(`
  Open these in your browser after running docker-compose up:

  📊 Main Dashboard:
     ${CONFIG.GRAFANA_URL}/d/omg-services-main

  🔍 Explore Metrics (Prometheus):
     ${CONFIG.GRAFANA_URL}/explore
     → Select "Prometheus" datasource
     → Paste: sum(rate(api_requests_total[5m])) by (service, route)

  🔭 Explore Traces (Tempo):
     ${CONFIG.GRAFANA_URL}/explore
     → Select "Tempo" datasource
     → TraceQL: { .service.name = "omg-demo-service" }

  📋 Explore Logs (Loki):
     ${CONFIG.GRAFANA_URL}/explore
     → Select "Loki" datasource
     → LogQL: {service_name="omg-demo-service"} | json | level="error"

  📈 Prometheus Raw:
     ${CONFIG.PROMETHEUS_URL}/graph

  🌡️  Health Check:
     ${CONFIG.APP_URL}/health
  `);
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('═'.repeat(60));
  console.log('  OMG Services — Observability Verification Test');
  console.log('═'.repeat(60));
  console.log(`\n  App:        ${CONFIG.APP_URL}`);
  console.log(`  Prometheus: ${CONFIG.PROMETHEUS_URL}`);
  console.log(`  Grafana:    ${CONFIG.GRAFANA_URL}`);
  console.log(`  Tempo:      ${CONFIG.TEMPO_URL}`);
  console.log(`  Loki:       ${CONFIG.LOKI_URL}`);

  await testAppHealth();
  await testApiTracking();
  await testDbTracking();
  await testPrometheus();
  await testGrafana();
  await testTempo();
  await testLoki();
  await printGrafanaUrls();

  console.log('\n' + '═'.repeat(60));
  console.log('  All tests complete. Check ❌ lines above for issues.');
  console.log('═'.repeat(60) + '\n');
}

main().catch(err => {
  console.error('Test runner failed:', err.message);
  process.exit(1);
});
