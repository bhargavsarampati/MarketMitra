import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const backend = process.env.BACKEND_URL || 'https://marketmitra-api-8bxd.onrender.com'
const frontend = process.env.FRONTEND_URL || 'https://marketmitra-phi.vercel.app'
const token = process.env.METRICS_TOKEN?.trim() ||
  (await readFile(new URL('../monitoring/secrets/metrics_token', import.meta.url), 'utf8')).trim()
assert.ok(token.length >= 32, 'Configure the same METRICS_TOKEN as the Render backend')

async function check(base, path, expected, options = {}) {
  const response = await fetch(new URL(path, base), { ...options, signal: AbortSignal.timeout(120_000), redirect: 'error' })
  assert.equal(response.status, expected, `${path}: expected ${expected}, got ${response.status}`)
  console.log(`Verified ${new URL(path, base).href}: HTTP ${expected}`)
  return response
}

await check(backend, '/healthz', 200)
await check(backend, '/readyz', 200)
await check(backend, '/metrics', 401)
const metrics = await check(backend, '/metrics', 200, { headers: { Authorization: `Bearer ${token}` } })
assert.match(metrics.headers.get('content-type'), /text\/plain/)
assert.match(metrics.headers.get('cache-control'), /no-store/)
const body = await metrics.text()
for (const name of ['marketmitra_http_requests_total', 'marketmitra_db_pool_size', 'marketmitra_http_requests_in_progress']) {
  assert.ok(body.includes(name), `Missing ${name}`)
}
assert.ok(!body.includes(token), 'Scrape credential must never appear in metrics')
assert.equal(metrics.headers.get('set-cookie'), null)
await check(frontend, '/', 200)
await check(frontend, '/studio', 200)
await check(frontend, '/sign-in', 200)
const api = await check(frontend, '/api/status', 401)
assert.equal(typeof (await api.json()).error, 'string', 'Vercel must proxy API requests to Render')
console.log('Verified frontend, backend, protected metrics, and Supabase readiness without creating user records.')
