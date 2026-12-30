import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApi, ApiError } from '../src/api.ts'
import { GroqCooldown, retrySeconds } from '../src/rate-limit.ts'

test('cooldown blocks repeated AI writes, preserves quick drafts, and expires without replay', async () => {
  let clock = 1000
  const cooldown = new GroqCooldown(() => clock)
  const calls = []
  const api = createApi(async (url, options) => {
    calls.push([url, options])
    return calls.length === 1
      ? Response.json({ error: 'Groq is busy', retryAfter: 2 }, { status: 429 })
      : Response.json({ ok: true })
  }, cooldown)
  await assert.rejects(
    api('generate', { mode: 'ai' }),
    (e) => e instanceof ApiError && e.status === 429 && e.retryAfter === 2,
  )
  assert.equal(cooldown.remaining(), 2, 'JSON-only wait must not become the default 60 seconds')
  for (const [route, body] of [
    ['generate', { mode: 'ai' }],
    ['extend', {}],
    ['refine', {}],
    ['analyze', {}],
  ]) {
    await assert.rejects(api(route, body), (e) => e.status === 429)
  }
  assert.equal(calls.length, 1, 'Repeated clicks must not reach the backend')
  assert.deepEqual(await api('generate', { mode: 'template' }), { ok: true })
  assert.deepEqual(await api('edit', { text: 'Saved manually' }), { ok: true })
  assert.deepEqual(await api('history'), { ok: true })
  clock += 2100
  assert.equal(cooldown.remaining(), 0)
  assert.equal(calls.length, 4, 'Cooldown expiry must not automatically replay generation')
  assert.deepEqual(await api('extend', {}), { ok: true })
  assert.equal(calls.length, 5)
  assert.equal(calls.at(-1)[1].method, 'POST')
})

test('proxy 429 with a non-JSON body respects Retry-After', async () => {
  const cooldown = new GroqCooldown(() => 0)
  const api = createApi(
    async () =>
      new Response('<html>Too many requests</html>', {
        status: 429,
        headers: { 'Retry-After': '12.2' },
      }),
    cooldown,
  )
  await assert.rejects(api('refine', {}), (e) => e.status === 429 && e.retryAfter === 13)
  assert.equal(cooldown.remaining(), 13)
})

test('auth rate limits and network errors do not lock AI generation', async () => {
  const cooldown = new GroqCooldown(() => 0)
  const api = createApi(
    async () =>
      Response.json({ error: 'Wait before signing in again', retryAfter: 60 }, { status: 429 }),
    cooldown,
  )
  await assert.rejects(api('login', {}), /Wait before signing in again/)
  assert.equal(cooldown.remaining(), 0)
  let calls = 0
  const broken = createApi(async () => {
    calls++
    throw Error('offline')
  }, cooldown)
  await assert.rejects(broken('generate', { mode: 'ai' }), /unreachable/)
  assert.equal(calls, 1, 'Ambiguous write failures must never auto-retry')
  assert.equal(cooldown.remaining(), 0)
})

test('retry duration uses the longer server instruction and safely handles malformed values', () => {
  assert.equal(retrySeconds(2, '10'), 10)
  assert.equal(retrySeconds(10, '2'), 10)
  assert.equal(retrySeconds(1.5, null), 2)
  assert.equal(retrySeconds(undefined, 'Thu, 01 Jan 1970 00:01:00 GMT', 0), 60)
  assert.equal(retrySeconds(undefined, '-1', 0), 60)
  for (const value of [undefined, null, 'bad', Infinity, NaN, 0, -2])
    assert.equal(retrySeconds(value, null), 60)
})

test('shared cooldown notifies listeners and cannot be shortened by another request', () => {
  let clock = 0
  let notifications = 0
  const cooldown = new GroqCooldown(() => clock)
  const unsubscribe = cooldown.subscribe(() => notifications++)
  cooldown.block(120)
  clock += 1000
  cooldown.block(2)
  assert.equal(cooldown.remaining(), 119)
  assert.equal(notifications, 2)
  unsubscribe()
  cooldown.block(60)
  assert.equal(notifications, 2)
})
