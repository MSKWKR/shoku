import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { nameOf } from './photo'
import { FakeServer } from './testing'

let server: FakeServer
beforeEach(() => {
  server = new FakeServer()
  vi.stubGlobal('fetch', server.fetch)
})
afterEach(() => vi.unstubAllGlobals())

const ask = () => nameOf('c'.repeat(40), new Blob(['jpeg']))

test.each([
  [{ status: 'named', name: ' 鮮奶 ' }, { state: 'named', name: '鮮奶' }],
  [{ status: 'named', name: ' ' }, { state: 'unavailable' }],
  [{ status: 'unsure', name: '' }, { state: 'unsure' }],
  [{ status: 'unavailable', name: '' }, { state: 'unavailable' }],
  [null, { state: 'unavailable' }],
])('the answer %j', async (answer, look) => {
  server.naming = answer
  expect(await ask()).toEqual(look)
  expect(server.requests).toEqual(['POST /api/v1/photo-name'])
})

test('no connection is told apart from a server that cannot', async () => {
  server.during = () => Promise.reject(new TypeError('offline'))
  expect(await ask()).toEqual({ state: 'offline' })
  server.during = () => new Response(null, { status: 500 })
  expect(await ask()).toEqual({ state: 'unavailable' })
})
