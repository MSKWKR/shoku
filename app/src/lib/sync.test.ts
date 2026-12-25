import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { db, getMeta } from './db'
import * as items from './items'
import { saveSettings } from './settings'
import { checkCode, getProblem, photoWork, syncNow } from './sync'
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

afterEach(async () => {
  await photoWork(CODE)
  vi.unstubAllGlobals()
})

test('sends local items and fetches those of the others', async () => {
  const mine = makeItem({ name: '魚', dirty: 1 })
  const theirs = makeItem({ name: '鹽' })
  await db.items.add(mine)
  server.put(theirs)
  await syncNow()
  expect(getProblem()).toBeNull()
  expect(server.items.has(mine.id)).toBe(true)
  expect((await items.listItems()).map((i) => [i.name, i.dirty]).sort()).toEqual([
    ['魚', 0],
    ['鹽', 0],
  ])
  expect(server.syncs[0].changes.items[0]).not.toHaveProperty('dirty')
})

test('different changes to one item are both kept', async () => {
  const egg = makeItem()
  await db.items.add({ ...egg, done: 1, done_by: '媽媽', done_at: LATER, dirty: 1 })
  server.put({ ...egg, qty: 6, qty_at: LATER })
  await syncNow()
  const both = { done: 1, done_by: '媽媽', qty: 6 }
  expect(await db.items.get(egg.id)).toMatchObject({ ...both, dirty: 0 })
  expect(server.items.get(egg.id)?.item).toMatchObject(both)
})

test('an item changed while the request is under way is sent again', async () => {
  const egg = makeItem({ dirty: 1 })
  await db.items.add(egg)
  server.during = async () => {
    server.during = () => undefined
    await items.changeQty(egg.id, 1)
  }
  await syncNow()
  expect(await db.items.get(egg.id)).toMatchObject({ qty: 2, dirty: 1 })
  await syncNow()
  expect(server.items.get(egg.id)?.item.qty).toBe(2)
  expect((await db.items.get(egg.id))?.dirty).toBe(0)
})

test('a replaced server gets everything back, photos too', async () => {
  await items.addItem('魚', '媽媽')
  await items.addPhoto(new ArrayBuffer(4), '媽媽')
  await syncNow()
  server.replace()
  await syncNow()
  expect(server.items.size).toBe(2)
  expect(server.photos.size).toBe(1)
  expect(await getMeta('server_id')).toBe(server.serverId)
  expect(await db.items.where('dirty').equals(1).count()).toBe(0)
})

test.each([
  ['unreachable', () => Promise.reject(new TypeError('offline'))],
  ['unauthorized', () => new Response(null, { status: 401 })],
  ['server', () => new Response(null, { status: 500 })],
  ['server', () => new Response('<html>Wi-Fi login</html>')],
  ['server', () => Response.json({ cursor: 1 })],
] as const)('%s is reported and nothing is lost', async (kind, answer) => {
  await items.addItem('魚', '媽媽')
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

test('a photo is sent before its item, then named', async () => {
  const { id } = await items.addPhoto(new ArrayBuffer(4), '媽媽')
  await syncNow()
  await photoWork(CODE)
  expect(server.requests[0]).toMatch(/^PUT /)
  expect(server.requests[1]).toBe('POST /api/v1/sync')
  expect(await db.items.get(id)).toMatchObject({ name: '鮮奶', naming: 0, dirty: 1 })
  await syncNow()
  expect(server.items.get(id)?.item.name).toBe('鮮奶')
})

test('a name written by hand wins over the one for the photo', async () => {
  const { id } = await items.addPhoto(new ArrayBuffer(4), '媽媽')
  server.during = async (request) => {
    if (request.endsWith('/name')) await items.rename(id, '豆漿')
  }
  await syncNow()
  await photoWork(CODE)
  expect((await db.items.get(id))?.name).toBe('豆漿')
})

test('an unsure answer is final, a failure is tried three times', async () => {
  const { id } = await items.addPhoto(new ArrayBuffer(4), '媽媽')
  const tries = async () => {
    await syncNow()
    await photoWork(CODE)
    return (await db.items.get(id))?.naming
  }
  server.naming = { status: 'later', name: '' }
  expect([await tries(), await tries(), await tries()]).toEqual([2, 1, 0])
  await db.items.update(id, { naming: 3 })
  server.naming = { status: 'unsure', name: '' }
  expect(await tries()).toBe(0)
  expect((await db.items.get(id))?.name).toBe('')
})

test('a photo the server refuses does not hold up the list', async () => {
  const { id } = await items.addPhoto(new ArrayBuffer(4), '媽媽')
  server.during = (request) =>
    request.startsWith('PUT') ? new Response(null, { status: 413 }) : undefined
  await syncNow()
  expect(getProblem()).toBeNull()
  expect(server.items.has(id)).toBe(true)
})

test('photos of the others are fetched once', async () => {
  const photo = crypto.randomUUID()
  server.photos.set(photo, new Uint8Array([1, 2]).buffer)
  server.put(makeItem({ name: '', photo }))
  server.put(makeItem({ name: '', photo: crypto.randomUUID() }))
  for (let i = 0; i < 2; i++) {
    await syncNow()
    await photoWork(CODE)
  }
  expect((await db.photos.get(photo))?.jpeg.byteLength).toBe(2)
  // One found, one missing: neither is asked for a second time.
  expect(server.requests.filter((r) => r.startsWith('GET'))).toHaveLength(2)
})
