import test from 'node:test'
import assert from 'node:assert/strict'
import { countable, trimmed } from './analytics.js'

test('only the hosted production game without a privacy signal counts visits', () => {
  const hosted = { production: true, packed: false, protocol: 'https:', privacy: false }
  assert.equal(countable(hosted), true)
  for (const change of [
    { production: false },
    { packed: true },
    { protocol: 'http:' },
    { protocol: 'file:' },
    { protocol: 'blob:' },
    { privacy: true },
  ])
    assert.equal(countable({ ...hosted, ...change }), false, JSON.stringify(change))
})

test('a reported visit keeps the page path and drops queries, fragments and unreadable addresses', () => {
  assert.deepEqual(trimmed({ type: 'pageview', url: 'https://example.test/?q=Whitefish#48.41,-114.33' }), {
    type: 'pageview',
    url: 'https://example.test/',
  })
  assert.equal(trimmed({ type: 'pageview', url: 'not a url' }), null)
})
