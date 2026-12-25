import Dexie from 'dexie'
import { beforeEach, expect, test, vi } from 'vitest'
import { db, getMeta } from './db'
import * as items from './items'
import * as store from './store'
import { makeItem, resetDb } from './testing'

beforeEach(resetDb)

test('a change shows at once and is saved behind it, in order', async () => {
  const seen = vi.fn()
  const stop = store.subscribe(seen)
  store.put([makeItem({ id: 'a' })])
  for (let i = 0; i < 5; i++) items.toggleBought('a', '媽媽')
  stop()
  expect(seen).toHaveBeenCalledTimes(6)
  expect(store.get('a')?.done).toBe(1)
  await store.saved()
  await store.load()
  expect(store.get('a')).toMatchObject({ done: 1, done_by: '媽媽', dirty: 1 })
})

test('the position is saved together with the items', async () => {
  store.put([makeItem({ id: 'a' })], { cursor: 7, server_id: 's' })
  await store.saved()
  await store.load()
  expect(store.getPosition()).toEqual({ cursor: 7, server_id: 's' })
  expect(await db.items.count()).toBe(1)
})

test('storage that fails does not stop the list', async () => {
  const broken = vi.spyOn(db.items, 'bulkPut').mockRejectedValueOnce(new Error('full'))
  store.put([makeItem({ id: 'a' })])
  await store.saved()
  broken.mockRestore()
  expect(store.get('a')).toBeDefined()
  store.put([makeItem({ id: 'b' })])
  await store.saved()
  expect(await db.items.toCollection().primaryKeys()).toEqual(['b'])
})

test('a phone from before loses its photos and keeps its list and settings', async () => {
  await db.delete()
  const old = new Dexie('shoku')
  old.version(1).stores({ items: 'id, dirty, naming', photos: 'id, uploaded', meta: 'key' })
  await old.table('items').bulkAdd([
    { ...makeItem({ id: 'named' }), photo: 'p', naming: 0 },
    { ...makeItem({ id: 'only-a-photo', name: '' }), photo: 'q', naming: 3 },
  ])
  await old.table('photos').add({ id: 'p', jpeg: new ArrayBuffer(1), uploaded: 1 })
  await old.table('meta').add({ key: 'code', value: 'c' })
  old.close()
  await db.open()
  await store.load()
  expect(store.all()).toEqual([makeItem({ id: 'named' })])
  expect(db.tables.map((t) => t.name).sort()).toEqual(['items', 'meta'])
  expect(await getMeta('code')).toBe('c')
})
