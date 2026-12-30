// UI regression with a static production build and deterministic API responses.
// No Python, database, Groq key or live provider quota is needed.
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { sample, emptyBrand } from '../src/model.ts'

const dist = new URL('../dist/', import.meta.url)
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname
    const file =
      path.startsWith('/assets/') || path === '/solea-serum.jpg' ? path.slice(1) : 'index.html'
    const body = await readFile(new URL(file, dist))
    response.setHeader(
      'Content-Type',
      file.endsWith('.js')
        ? 'text/javascript'
        : file.endsWith('.css')
          ? 'text/css'
          : file.endsWith('.html')
            ? 'text/html'
            : 'application/octet-stream',
    )
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER || 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  const calls = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/**', async (route) => {
    const name = new URL(route.request().url()).pathname.slice(5)
    const body = route.request().postDataJSON()
    calls.push([name, body])
    if (name === 'me') return route.fulfill({ json: { email: null, brand: emptyBrand } })
    if (name === 'status')
      return route.fulfill({ json: { online: true, model: 'fixture', vision: 'fixture' } })
    if (
      name === 'generate' &&
      body.mode === 'ai' &&
      calls.filter(([r, b]) => r === 'generate' && b?.mode === 'ai').length === 1
    )
      return route.fulfill({
        status: 429,
        headers: { 'Retry-After': '3' },
        json: { error: 'Groq is at capacity', retryAfter: 3 },
      })
    if (name === 'generate')
      return route.fulfill({
        json: {
          ...sample,
          id: 'fixture-draft',
          revision: 0,
          product: body.product,
          mode: body.mode,
          studio: { size: 'Medium', count: 1, channels: {} },
        },
      })
    return route.fulfill({ status: 404, json: { error: 'Unexpected fixture request' } })
  })
  await page.goto(`http://127.0.0.1:${server.address().port}/studio`, { waitUntil: 'networkidle' })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Generate content').click()
  await button('Confirm & generate').click()
  await page.waitForFunction(() =>
    document.querySelector('dialog .error')?.textContent.includes('Try again in'),
  )
  assert.equal(await button('Confirm & generate').isDisabled(), true)
  assert.equal(await button('Use quick draft').isEnabled(), true)
  assert.match(await page.locator('dialog .error').innerText(), /quick drafts are available/)
  await button('Use quick draft').click()
  await page.locator('dialog').waitFor({ state: 'hidden' })
  assert.equal(calls.filter(([r, b]) => r === 'generate' && b.mode === 'template').length, 1)
  await page.waitForFunction(
    () => !document.querySelector('.error')?.textContent.includes('Try again in'),
  )
  assert.equal(
    calls.filter(([r, b]) => r === 'generate' && b.mode === 'ai').length,
    1,
    'Cooldown expiry must not restart generation',
  )
  await button('Generate content').click()
  assert.equal(await button('Confirm & generate').isEnabled(), true)
  await button('Confirm & generate').click()
  await page.locator('dialog').waitFor({ state: 'hidden' })
  assert.equal(calls.filter(([r, b]) => r === 'generate' && b.mode === 'ai').length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'Browser passed: countdown, disabled AI submission, quick draft during cooldown, manual resume, no automatic replay.',
  )
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
}
