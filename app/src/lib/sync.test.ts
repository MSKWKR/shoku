import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { db } from './db'
import * as items from './items'
import { saveSettings } from './settings'
import * as store from './store'
import { checkCode, getProblem, syncNow } from './sync'
import { FakeServer, makeItem, resetDb } from './testing'

const CODE = 'c'.repeat(40)
const LATER = '2026-01-02T00:00:00.000Z'
let server: FakeServer

beforeEach(async () => {
  await resetDb()
  server = new FakeServer()
  vi.stubGlobal('fetch', server.fetch)
  await saveSettings({ code: CODE, person: '媽媽' })
})

afterEach(() => vi.unstubAllGlobals())

test('sends local items and fetches those of the others', async () => {
  const mine = makeItem({ name: '魚', dirty: 1 })
  const theirs = makeItem({ name: '鹽' })
  store.put([mine])
  server.put(theirs)
  await syncNow()
  expect(getProblem()).toBeNull()
  expect(server.items.has(mine.id)).toBe(true)
  expect(store.all().map((i) => [i.name, i.dirty]).sort()).toEqual([
    ['魚', 0],
    ['鹽', 0],
  ])
  expect(server.syncs[0].changes.items[0]).not.toHaveProperty('dirty')
})

test('different changes to one item are both kept', async () => {
  const egg = makeItem()
  store.put([{ ...egg, done: 1, done_by: '媽媽', done_at: LATER, dirty: 1 }])
  server.put({ ...egg, qty: 6, qty_at: LATER })
  await syncNow()
  const both = { done: 1, done_by: '媽媽', qty: 6 }
  expect(store.get(egg.id)).toMatchObject({ ...both, dirty: 0 })
  expect(server.items.get(egg.id)?.item).toMatchObject(both)
})

test('an item changed while the request is under way is sent again', async () => {
  const egg = makeItem({ dirty: 1 })
  store.put([egg])
  server.during = () => {
    server.during = () => undefined
    items.changeQty(egg.id, 1)
  }
  await syncNow()
  expect(store.get(egg.id)).toMatchObject({ qty: 2, dirty: 1 })
  await syncNow()
  expect(server.items.get(egg.id)?.item.qty).toBe(2)
  expect(store.get(egg.id)?.dirty).toBe(0)
})

test('a replaced server gets everything back', async () => {
  items.addItem('魚', '媽媽')
  items.addItem('鹽', '媽媽')
  await syncNow()
  server.replace()
  await syncNow()
  expect(server.items.size).toBe(2)
  expect(store.getPosition().server_id).toBe(server.serverId)
  expect(store.all().filter((i) => i.dirty)).toEqual([])
})

test.each([
  ['unreachable', () => Promise.reject(new TypeError('offline'))],
  ['unauthorized', () => new Response(null, { status: 401 })],
  ['server', () => new Response(null, { status: 500 })],
  ['server', () => new Response('<html>Wi-Fi login</html>')],
  ['server', () => Response.json({ cursor: 1 })],
] as const)('%s is reported and nothing is lost', async (kind, answer) => {
  items.addItem('魚', '媽媽')
  server.during = answer
  await syncNow()
  expect(getProblem()).toBe(kind)
  expect(await checkCode(CODE)).toBe(kind)
  server.during = () => undefined
  await syncNow()
  expect(getProblem()).toBeNull()
  expect(server.items.size).toBe(1)
})

test('a code that cannot be a token is refused without asking', async () => {
  expect(await checkCode('家庭密碼')).toBe('unauthorized')
  expect(server.requests).toEqual([])
})

test('an answer without news neither redraws nor saves', async () => {
  items.addItem('魚', '媽媽')
  await syncNow()
  await syncNow()
  await store.saved()
  const drawn = vi.fn()
  const stop = store.subscribe(drawn)
  const write = vi.spyOn(db.items, 'bulkPut')
  await syncNow()
  await store.saved()
  stop()
  expect(drawn).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  write.mockRestore()
})
