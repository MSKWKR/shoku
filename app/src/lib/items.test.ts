import { beforeEach, expect, test } from 'vitest'
import { daysAgoIso } from './clock'
import { db } from './db'
import * as items from './items'
import { makeItem, resetDb } from './testing'

beforeEach(resetDb)

const names = async () => (await items.listItems()).map((i) => i.name)
const only = async () => (await items.listItems())[0]

test('adds an item once, with who added it', async () => {
  const undo = await items.addItem('  鮮奶 ', '媽媽')
  expect(undo?.text).toBe('加了「鮮奶」')
  expect(await only()).toMatchObject({ name: '鮮奶', qty: 1, added_by: '媽媽', dirty: 1 })
  const again = await items.addItem('鮮奶', '媽媽')
  expect(again).toEqual({ text: '「鮮奶」已經在清單上了', steps: [] })
  expect(await names()).toEqual(['鮮奶'])
})

test('blank names are ignored and long ones are cut', async () => {
  expect(await items.addItem(' \n　', '')).toBeNull()
  await items.addItem('長'.repeat(50), '')
  expect(await names()).toEqual(['長'.repeat(items.MAX_NAME)])
})

test('a bought item can be added again', async () => {
  await db.items.add(makeItem({ name: '鮮奶', done: 1 }))
  await items.addItem('鮮奶', '')
  expect(await names()).toEqual(['鮮奶', '鮮奶'])
})

test('buying and undoing it', async () => {
  await db.items.add(makeItem({ id: 'a' }))
  const undo = await items.toggleBought('a', '小明')
  expect(undo?.text).toBe('「雞蛋」買到了')
  expect(await only()).toMatchObject({ done: 1, done_by: '小明', dirty: 1 })
  await items.undo(undo!)
  expect(await only()).toMatchObject({ done: 0, done_by: '' })
})

test('undoing a removal keeps the place in the list', async () => {
  await db.items.bulkAdd([
    makeItem({ name: '一', created_at: '2026-01-01T00:00:01.000Z' }),
    makeItem({ name: '二', created_at: '2026-01-01T00:00:02.000Z' }),
    makeItem({ name: '三', created_at: '2026-01-01T00:00:03.000Z' }),
  ])
  const undo = await items.removeItem((await items.listItems())[1])
  expect(await names()).toEqual(['一', '三'])
  await items.undo(undo)
  expect(await names()).toEqual(['一', '二', '三'])
})

test('undo leaves alone what someone else changed since', async () => {
  await db.items.add(makeItem({ id: 'a' }))
  const undo = await items.toggleBought('a', '媽媽')
  const later = { done: 1, done_by: '小明', done_at: '2999-01-01T00:00:00.000Z', qty: 5 } as const
  await db.items.update('a', later)
  await items.undo(undo!)
  expect(await only()).toMatchObject(later)
})

test('a change is always later than the one before, even if a clock was wrong', async () => {
  await db.items.add(makeItem({ id: 'a', qty_at: '2999-01-01T00:00:00.000Z' }))
  await items.changeQty('a', 1)
  expect(await only()).toMatchObject({ qty: 2, qty_at: '2999-01-01T00:00:00.001Z' })
})

test('the quantity stays between 1 and 99', async () => {
  await db.items.bulkAdd([makeItem({ id: 'a', qty: 1 }), makeItem({ id: 'b', qty: 99 })])
  await items.changeQty('a', -1)
  await items.changeQty('b', 1)
  expect((await items.listItems()).map((i) => [i.qty, i.dirty])).toEqual([
    [1, 0],
    [99, 0],
  ])
})

test('clearing takes away only the items that were on screen', async () => {
  await db.items.bulkAdd([makeItem({ id: 'a', done: 1 }), makeItem({ id: 'b', done: 1 })])
  const undo = await items.clearBought(['a'])
  expect(undo.text).toBe('收掉了 1 樣')
  expect((await items.listItems()).map((i) => i.id)).toEqual(['b'])
  await items.undo(undo)
  expect((await items.listItems()).map((i) => i.id)).toEqual(['a', 'b'])
})

test('removed items can be put back for 30 days', async () => {
  const removed = (name: string, days: number) =>
    makeItem({ name, removed: 1, done: 1, removed_at: daysAgoIso(days) })
  await db.items.bulkAdd([
    removed('魚', 2),
    removed('鮮奶', 3),
    removed('魚', 4),
    removed('鹽', 31),
    makeItem({ name: '鮮奶' }),
  ])
  const list = await items.listRemoved()
  expect(list.map((i) => i.name)).toEqual(['魚'])
  await items.putBack(list[0])
  expect(await db.items.get(list[0].id)).toMatchObject({ removed: 0, done: 0, dirty: 1 })
})

test('a photo is an item without a name until someone writes one', async () => {
  const { id, undo } = await items.addPhoto(new ArrayBuffer(3), '媽媽')
  expect(undo.text).toBe('照片加到清單了')
  expect(await only()).toMatchObject({ name: '', naming: 3 })
  await items.rename(id, '醬油')
  expect(await only()).toMatchObject({ name: '醬油', naming: 0 })
})

test('old removed items and their photos are forgotten, unsent ones are not', async () => {
  const old = { removed: 1, removed_at: daysAgoIso(31) } as const
  await db.items.bulkAdd([
    makeItem({ id: 'gone', photo: 'p1', ...old }),
    makeItem({ id: 'unsent', dirty: 1, ...old }),
    makeItem({ id: 'here', photo: 'p2' }),
  ])
  await db.photos.bulkAdd(
    ['p1', 'p2'].map((id) => ({ id, jpeg: new ArrayBuffer(1), uploaded: 1 as const })),
  )
  await items.forgetOld()
  expect(await db.items.toCollection().primaryKeys()).toEqual(['here', 'unsent'])
  expect(await db.photos.toCollection().primaryKeys()).toEqual(['p2'])
})
