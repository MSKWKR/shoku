import { beforeEach, expect, test } from 'vitest'
import { bumpIso, daysAgoIso } from './clock'
import { db } from './db'
import * as items from './items'
import * as store from './store'
import { makeItem, resetDb } from './testing'

beforeEach(resetDb)

const list = () => items.listed(store.all())
const names = () => list().map((i) => i.name)

test('adds an item once, with who added it', () => {
  const undo = items.addItem('  鮮奶 ', '媽媽')
  expect(undo?.text).toBe('加了「鮮奶」')
  expect(list()[0]).toMatchObject({ name: '鮮奶', qty: 1, added_by: '媽媽', dirty: 1 })
  const again = items.addItem('鮮奶', '媽媽')
  expect(again).toEqual({ text: '「鮮奶」已經在清單上了', steps: [] })
  expect(names()).toEqual(['鮮奶'])
})

test('blank names are ignored and long ones are cut', () => {
  expect(items.addItem(' \n　', '')).toBeNull()
  items.addItem('長'.repeat(50), '')
  expect(names()).toEqual(['長'.repeat(items.MAX_NAME)])
})

test('a bought item can be added again', () => {
  store.put([makeItem({ name: '鮮奶', done: 1 })])
  items.addItem('鮮奶', '')
  expect(names()).toEqual(['鮮奶', '鮮奶'])
})

test('buying and undoing it', () => {
  store.put([makeItem({ id: 'a' })])
  const undo = items.toggleBought('a', '小明')
  expect(undo?.text).toBe('「雞蛋」買到了')
  expect(store.get('a')).toMatchObject({ done: 1, done_by: '小明', dirty: 1 })
  items.undo(undo!)
  expect(store.get('a')).toMatchObject({ done: 0, done_by: '' })
})

test('undoing a removal keeps the place in the list', () => {
  store.put([
    makeItem({ name: '三', created_at: '2026-01-01T00:00:03.000Z' }),
    makeItem({ name: '一', created_at: '2026-01-01T00:00:01.000Z' }),
    makeItem({ name: '二', created_at: '2026-01-01T00:00:02.000Z' }),
  ])
  const undo = items.removeItem(list()[1])
  expect(names()).toEqual(['一', '三'])
  items.undo(undo)
  expect(names()).toEqual(['一', '二', '三'])
})

test('undo leaves alone what someone else changed since', () => {
  store.put([makeItem({ id: 'a' })])
  const undo = items.toggleBought('a', '媽媽')
  const later = { done: 1, done_by: '小明', done_at: '2999-01-01T00:00:00.000Z', qty: 5 } as const
  store.put([{ ...store.get('a')!, ...later }])
  items.undo(undo!)
  expect(store.get('a')).toMatchObject(later)
})

test('a change is always later than the one before, even if a clock was wrong', () => {
  store.put([makeItem({ id: 'a', qty_at: '2999-01-01T00:00:00.000Z' })])
  items.changeQty('a', 1)
  expect(store.get('a')).toMatchObject({ qty: 2, qty_at: '2999-01-01T00:00:00.001Z' })
  expect(bumpIso('9999-12-31T23:59:59.999Z')).toBe('9999-12-31T23:59:59.999Z')
})

test('the quantity stays between 1 and 99', () => {
  store.put([makeItem({ id: 'a', qty: 1 }), makeItem({ id: 'b', qty: 99 })])
  items.changeQty('a', -1)
  items.changeQty('b', 1)
  expect(store.get('a')).toMatchObject({ qty: 1, dirty: 0 })
  expect(store.get('b')).toMatchObject({ qty: 99, dirty: 0 })
})

test('clearing takes away only the items that were on screen', () => {
  store.put([makeItem({ id: 'a', done: 1 }), makeItem({ id: 'b', done: 1 })])
  const undo = items.clearBought(['a'])
  expect(undo.text).toBe('收掉了 1 樣')
  expect(list().map((i) => i.id)).toEqual(['b'])
  items.undo(undo)
  expect(list().map((i) => i.id)).toEqual(['a', 'b'])
})

test('removed items can be put back for 30 days', () => {
  const removed = (name: string, days: number) =>
    makeItem({ name, removed: 1, done: 1, removed_at: daysAgoIso(days) })
  store.put([
    removed('魚', 2),
    removed('鮮奶', 3),
    removed('魚', 4),
    removed('鹽', 31),
    makeItem({ name: '鮮奶' }),
  ])
  const lately = items.removedLately(store.all())
  expect(lately.map((i) => i.name)).toEqual(['魚'])
  items.putBack(lately[0])
  expect(store.get(lately[0].id)).toMatchObject({ removed: 0, done: 0, dirty: 1 })
})

test('old removed items are forgotten, unsent ones are not', async () => {
  const old = { removed: 1, removed_at: daysAgoIso(31) } as const
  store.put([
    makeItem({ id: 'gone', ...old }),
    makeItem({ id: 'unsent', dirty: 1, ...old }),
    makeItem({ id: 'here' }),
  ])
  items.forgetOld()
  expect(store.all().map((i) => i.id)).toEqual(['here', 'unsent'])
  await store.saved()
  expect(await db.items.toCollection().primaryKeys()).toEqual(['here', 'unsent'])
})
