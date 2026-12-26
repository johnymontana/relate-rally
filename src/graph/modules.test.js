import assert from 'node:assert/strict'
import { test } from 'node:test'
import { moduleLoader } from './modules.js'

test('two disposable clients share compiled code but allocate independent memory', async () => {
  let calls = 0
  const load = moduleLoader(() => {
    calls++
    // (module (memory (export "m") 1))
    return WebAssembly.compile(
      Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 5, 1, 1, 109, 2, 0),
    )
  })
  const [a, b] = await Promise.all([load(), load()])
  assert.equal(a, b)
  const first = await WebAssembly.instantiate(structuredClone(a))
  new Uint8Array(first.exports.m.buffer)[0] = 42
  const second = await WebAssembly.instantiate(structuredClone(b))
  assert.equal(new Uint8Array(second.exports.m.buffer)[0], 0)
  assert.equal(await load(), a)
  assert.equal(calls, 1)
})

test('cancelling one waiter leaves the shared preload alive', async () => {
  const pending = Promise.withResolvers()
  let request
  const load = moduleLoader((signal) => {
    request = signal
    return pending.promise
  })
  const cancel = new AbortController()
  const waiter = load(cancel.signal)
  const kept = load()
  cancel.abort()
  await assert.rejects(waiter, { name: 'AbortError' })
  assert.equal(request.aborted, false)
  pending.resolve('compiled')
  assert.equal(await kept, 'compiled')
})

test('last cancellation aborts the request and a late failure cannot evict its replacement', async () => {
  const old = Promise.withResolvers()
  const requests = []
  const load = moduleLoader((signal) => {
    requests.push(signal)
    return requests.length === 1 ? old.promise : Promise.resolve('replacement')
  })
  const cancel = new AbortController()
  const waiter = load(cancel.signal)
  cancel.abort()
  await assert.rejects(waiter, { name: 'AbortError' })
  assert.equal(requests[0].aborted, true)
  assert.equal(await load(), 'replacement')
  old.reject(Error('stale'))
  await Promise.resolve()
  assert.equal(await load(), 'replacement')
  assert.equal(requests.length, 2)
})

test('a rejected compilation can be retried and an already cancelled call does no work', async () => {
  let calls = 0
  const load = moduleLoader(async () => {
    if (++calls === 1) throw Error('missing asset')
    return 'retry'
  })
  await assert.rejects(load(AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls, 0)
  await assert.rejects(load(), /missing asset/)
  assert.equal(await load(), 'retry')
  await assert.rejects(load(AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls, 2)
})
