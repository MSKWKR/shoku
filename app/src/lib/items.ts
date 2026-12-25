import { bumpIso, daysAgoIso, nowIso } from './clock'
import { db } from './db'
import type { StoredItem } from './types'

export const MAX_NAME = 30
export const MAX_QTY = 99
export const KEEP_REMOVED_DAYS = 30
const NAMING_TRIES = 3

type Change =
  | { field: 'name'; value: string }
  | { field: 'qty'; value: number }
  | { field: 'done'; value: 0 | 1; by: string }
  | { field: 'removed'; value: 0 | 1 }

/** How to take one change back, as long as nobody has changed the same thing since. */
interface Step {
  id: string
  at: string
  back: Change
}

export interface Undo {
  text: string
  /** Empty: only a message. */
  steps: Step[]
}

export const label = (item: { name: string }) => item.name || '照片裡的東西'

export const cleanName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)

/** Changes one value of an item and says how to undo that. */
async function set(id: string, change: Change): Promise<Step | null> {
  const item = await db.items.get(id)
  if (!item || item[change.field] === change.value) return null
  const at = bumpIso(item[`${change.field}_at`])
  const back = { field: change.field, value: item[change.field] } as Change
  if (back.field === 'done') back.by = item.done_by
  await db.items.update(id, {
    [change.field]: change.value,
    [`${change.field}_at`]: at,
    dirty: 1,
    ...(change.field === 'done' && { done_by: change.by }),
    ...(change.field === 'name' && { naming: 0 }),
  })
  return { id, at, back }
}

async function setAll(text: string, changes: [id: string, change: Change][]): Promise<Undo> {
  return db.transaction('rw', db.items, async () => {
    const steps: Step[] = []
    for (const [id, change] of changes) {
      const step = await set(id, change)
      if (step) steps.push(step)
    }
    return { text, steps }
  })
}

/** Reverses this phone's own change only: what the family changed since then stays. */
export async function undo({ steps }: Undo): Promise<void> {
  await db.transaction('rw', db.items, async () => {
    for (const { id, at, back } of steps) {
      const item = await db.items.get(id)
      if (item && item[`${back.field}_at`] === at) await set(id, back)
    }
  })
}

function newItem(name: string, person: string): StoredItem {
  const at = nowIso()
  return {
    id: crypto.randomUUID(),
    name,
    name_at: at,
    qty: 1,
    qty_at: at,
    done: 0,
    done_by: '',
    done_at: at,
    removed: 0,
    removed_at: at,
    photo: null,
    added_by: person,
    created_at: at,
    dirty: 1,
    naming: 0,
  }
}

const added = (text: string, item: StoredItem): Undo => ({
  text,
  steps: [{ id: item.id, at: item.removed_at, back: { field: 'removed', value: 1 } }],
})

export async function addItem(rawName: string, person: string): Promise<Undo | null> {
  const name = cleanName(rawName)
  if (!name) return null
  return db.transaction('rw', db.items, async () => {
    const there = await db.items.filter((i) => i.name === name && !i.done && !i.removed).first()
    if (there) return { text: `「${name}」已經在清單上了`, steps: [] }
    const item = newItem(name, person)
    await db.items.add(item)
    return added(`加了「${name}」`, item)
  })
}

export async function addPhoto(
  jpeg: ArrayBuffer,
  person: string,
): Promise<{ id: string; undo: Undo }> {
  const photo = crypto.randomUUID()
  const item = { ...newItem('', person), photo, naming: NAMING_TRIES }
  await db.transaction('rw', db.items, db.photos, async () => {
    await db.photos.add({ id: photo, jpeg, uploaded: 0 })
    await db.items.add(item)
  })
  return { id: item.id, undo: added('照片加到清單了', item) }
}

export async function toggleBought(id: string, person: string): Promise<Undo | null> {
  const item = await db.items.get(id)
  if (!item) return null
  const text = item.done ? `「${label(item)}」還沒買` : `「${label(item)}」買到了`
  const value = item.done ? 0 : 1
  return setAll(text, [[id, { field: 'done', value, by: value ? person : '' }]])
}

export async function rename(id: string, rawName: string): Promise<Undo | null> {
  const name = cleanName(rawName)
  return name ? setAll(`改成「${name}」`, [[id, { field: 'name', value: name }]]) : null
}

export async function changeQty(id: string, by: 1 | -1): Promise<void> {
  await db.transaction('rw', db.items, async () => {
    const item = await db.items.get(id)
    if (!item) return
    const value = Math.min(MAX_QTY, Math.max(1, item.qty + by))
    await set(id, { field: 'qty', value })
  })
}

export function removeItem(item: { id: string; name: string }): Promise<Undo> {
  return setAll(`拿掉了「${label(item)}」`, [[item.id, { field: 'removed', value: 1 }]])
}

/** Takes away the bought items that were on screen, not one that was ticked just now elsewhere. */
export function clearBought(ids: string[]): Promise<Undo> {
  return setAll(
    `收掉了 ${ids.length} 樣`,
    ids.map((id) => [id, { field: 'removed', value: 1 }]),
  )
}

export function putBack(item: { id: string; name: string }): Promise<Undo> {
  return setAll(`「${label(item)}」放回清單了`, [
    [item.id, { field: 'removed', value: 0 }],
    [item.id, { field: 'done', value: 0, by: '' }],
  ])
}

/** What is on the list, in the order it was added. */
export async function listItems(): Promise<StoredItem[]> {
  const items = await db.items.filter((i) => !i.removed).toArray()
  return items.sort((a, b) => (a.created_at + a.id < b.created_at + b.id ? -1 : 1))
}

/** What was taken off lately, newest first, without things that are on the list again. */
export async function listRemoved(): Promise<StoredItem[]> {
  const items = await db.items.toArray()
  const seen = new Set(items.filter((i) => !i.removed && i.name).map((i) => i.name))
  const cutoff = daysAgoIso(KEEP_REMOVED_DAYS)
  return items
    .filter((i) => i.removed && i.removed_at > cutoff)
    .sort((a, b) => (a.removed_at < b.removed_at ? 1 : -1))
    .filter((i) => {
      if (!i.name) return true
      if (seen.has(i.name)) return false
      seen.add(i.name)
      return true
    })
}

/** Forgets what can no longer be put back. */
export async function forgetOld(): Promise<void> {
  const cutoff = daysAgoIso(KEEP_REMOVED_DAYS)
  await db.transaction('rw', db.items, db.photos, async () => {
    await db.items.filter((i) => !!i.removed && !i.dirty && i.removed_at < cutoff).delete()
    const used = new Set((await db.items.toArray()).map((i) => i.photo))
    await db.photos.filter((p) => !used.has(p.id)).delete()
  })
}
