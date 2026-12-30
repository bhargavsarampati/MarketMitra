import { mkdir, writeFile } from 'node:fs/promises'

const source = { type: 'prometheus', uid: 'marketmitra-prometheus' }
const api = 'job="marketmitra-api",route=~"/api/.*"'
const interactive = `${api},route!~"/api/(generate|extend|regenerate|refine|analyze|check-groq)"`
const panels = []
function panel(title, type, expressions, unit, description = '') {
  const index = panels.length
  panels.push({
    id: index + 1, title, type, description, datasource: source,
    gridPos: { x: index % 2 * 12, y: Math.floor(index / 2) * 8, w: 12, h: 8 },
    fieldConfig: { defaults: { unit, min: 0 }, overrides: [] },
    options: type === 'stat'
      ? { reduceOptions: { calcs: ['lastNotNull'], values: false }, colorMode: 'value', graphMode: 'area' }
      : { legend: { displayMode: 'list', placement: 'bottom' }, tooltip: { mode: 'multi' } },
    targets: expressions.map(([expr, legendFormat], index) => ({
      refId: String.fromCharCode(65 + index), expr, legendFormat, datasource: source,
      ...(type === 'stat' ? { instant: true, range: false } : {}),
    })),
  })
}
panel('API metrics available', 'stat', [['up{job="marketmitra-api"}', 'API']], 'none',
  '1 means the API is reachable and Prometheus can authenticate. A missing series means the target is not configured.')
panel('Website and Supabase readiness', 'stat', [['probe_success{job="marketmitra-web"}', '{{instance}}']], 'none',
  'Frontend HTTP check and backend readiness check. Readiness executes SELECT 1 through the application database pool.')
panel('API requests per second', 'timeseries', [[`sum by (route) (rate(marketmitra_http_requests_total{${api}}[$__rate_interval]))`, '{{route}}']], 'reqps')
panel('API 5xx percentage', 'timeseries', [[`100 * (sum(rate(marketmitra_http_requests_total{${api},status=~"5.."}[$__rate_interval])) or vector(0)) / clamp_min(sum(rate(marketmitra_http_requests_total{${api}}[$__rate_interval])), 0.001)`, '5xx']], 'percent')
panel('Interactive API latency', 'timeseries', [
  [`histogram_quantile(0.50, sum by (le) (rate(marketmitra_http_request_duration_seconds_bucket{${interactive}}[$__rate_interval])))`, 'p50'],
  [`histogram_quantile(0.95, sum by (le) (rate(marketmitra_http_request_duration_seconds_bucket{${interactive}}[$__rate_interval])))`, 'p95'],
], 's', 'Excludes AI calls, which can legitimately take longer. Measures server processing time, including database and provider waits.')
panel('AI request latency by operation', 'timeseries', [[
  'histogram_quantile(0.95, sum by (le, route) (rate(marketmitra_http_request_duration_seconds_bucket{job="marketmitra-api",route=~"/api/(generate|extend|regenerate|refine|analyze|check-groq)"}[$__rate_interval])))', '{{route}} p95',
]], 's', 'Generate includes both quick drafts and AI generation. No prompts, model keys or user details are collected.')
panel('Requests in progress', 'timeseries', [['marketmitra_http_requests_in_progress{job="marketmitra-api"}', 'Requests']], 'short')
panel('Supabase connection pool', 'timeseries', [
  ['marketmitra_db_pool_size{job="marketmitra-api"}', 'Open'],
  ['marketmitra_db_pool_available{job="marketmitra-api"}', 'Available'],
  ['marketmitra_db_pool_waiting{job="marketmitra-api"}', 'Waiting'],
  ['marketmitra_db_pool_max{job="marketmitra-api"}', 'Limit'],
], 'short')
panel('API responses by status', 'timeseries', [[`sum by (status) (rate(marketmitra_http_requests_total{${api}}[$__rate_interval]))`, '{{status}}']], 'reqps')
panel('Rate limited API requests', 'timeseries', [[`sum by (route) (rate(marketmitra_http_requests_total{${api},status="429"}[$__rate_interval]))`, '{{route}}']], 'reqps')
panel('API resident memory', 'timeseries', [['process_resident_memory_bytes{job="marketmitra-api"}', 'Memory']], 'bytes')
panel('API CPU usage', 'timeseries', [['rate(process_cpu_seconds_total{job="marketmitra-api"}[$__rate_interval])', 'CPU cores']], 'short')
panel('Public page and readiness latency', 'timeseries', [['probe_duration_seconds{job="marketmitra-web"}', '{{instance}}']], 's')
panel('Active alerts', 'stat', [['count(ALERTS{alertstate="firing",alertname=~"MarketMitra.*"}) or vector(0)', 'Firing alerts']], 'short',
  'Alert rules run in Prometheus. Connect an Alertmanager to deliver notifications; no email or messaging destinations are configured.')

await mkdir(new URL('../monitoring/grafana/dashboards/', import.meta.url), { recursive: true })
await writeFile(new URL('../monitoring/grafana/dashboards/marketmitra.json', import.meta.url), JSON.stringify({
  uid: 'marketmitra-overview', title: 'MarketMitra · Production', schemaVersion: 39, version: 1,
  tags: ['marketmitra', 'prometheus', 'render', 'supabase', 'vercel'], timezone: 'browser',
  editable: false, refresh: '30s', time: { from: 'now-1h', to: 'now' }, panels,
  links: [
    { title: 'MarketMitra', type: 'link', url: 'https://marketmitra-phi.vercel.app', targetBlank: true },
    { title: 'API readiness', type: 'link', url: 'https://marketmitra-api-8bxd.onrender.com/readyz', targetBlank: true },
  ],
}, null, 2) + '\n')
console.log('Generated MarketMitra Grafana dashboard (14 panels).')
