import { bumpIso, daysAgoIso, nowIso } from './clock'
import * as store from './store'
import type { StoredItem } from './types'

export const MAX_NAME = 30
export const MAX_QTY = 99
export const KEEP_REMOVED_DAYS = 30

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

export const cleanName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)

function apply(item: StoredItem, change: Change): StoredItem {
  return {
    ...item,
    [change.field]: change.value,
    [`${change.field}_at`]: bumpIso(item[`${change.field}_at`]),
    ...(change.field === 'done' && { done_by: change.by }),
    dirty: 1,
  }
}

/** Makes changes at once and says how to undo them. */
function change(text: string, changes: [id: string, change: Change][]): Undo {
  const steps: Step[] = []
  const changed = new Map<string, StoredItem>()
  for (const [id, wanted] of changes) {
    const item = changed.get(id) ?? store.get(id)
    if (!item || item[wanted.field] === wanted.value) continue
    const next = apply(item, wanted)
    const back = { field: wanted.field, value: item[wanted.field] } as Change
    if (back.field === 'done') back.by = item.done_by
    steps.push({ id, at: next[`${wanted.field}_at`], back })
    changed.set(id, next)
  }
  if (changed.size > 0) store.put([...changed.values()])
  return { text, steps }
}

/** Reverses this phone's own change only: what the family changed since then stays. */
export function undo({ steps }: Undo): void {
  const mine = steps.filter(({ id, at, back }) => store.get(id)?.[`${back.field}_at`] === at)
  change(
    '',
    mine.map(({ id, back }) => [id, back]),
  )
}

export function addItem(rawName: string, person: string): Undo | null {
  const name = cleanName(rawName)
  if (!name) return null
  if (store.all().some((i) => i.name === name && !i.done && !i.removed)) {
    return { text: `「${name}」已經在清單上了`, steps: [] }
  }
  const at = nowIso()
  const item: StoredItem = {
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
    added_by: person,
    created_at: at,
    dirty: 1,
  }
  store.put([item])
  return { text: `加了「${name}」`, steps: [{ id: item.id, at, back: { field: 'removed', value: 1 } }] }
}

export function toggleBought(id: string, person: string): Undo | null {
  const item = store.get(id)
  if (!item) return null
  const value = item.done ? 0 : 1
  return change(`「${item.name}」${value ? '買到了' : '還沒買'}`, [
    [id, { field: 'done', value, by: value ? person : '' }],
  ])
}

export function rename(id: string, rawName: string): Undo | null {
  const name = cleanName(rawName)
  return name ? change(`改成「${name}」`, [[id, { field: 'name', value: name }]]) : null
}

export function changeQty(id: string, by: 1 | -1): void {
  const item = store.get(id)
  if (!item) return
  const value = Math.min(MAX_QTY, Math.max(1, item.qty + by))
  change('', [[id, { field: 'qty', value }]])
}

export function removeItem({ id, name }: { id: string; name: string }): Undo {
  return change(`拿掉了「${name}」`, [[id, { field: 'removed', value: 1 }]])
}

/** Takes away the bought items that were on screen, not one that was ticked just now elsewhere. */
export function clearBought(ids: string[]): Undo {
  return change(
    `收掉了 ${ids.length} 樣`,
    ids.map((id) => [id, { field: 'removed', value: 1 }]),
  )
}

export function putBack({ id, name }: { id: string; name: string }): Undo {
  return change(`「${name}」放回清單了`, [
    [id, { field: 'removed', value: 0 }],
    [id, { field: 'done', value: 0, by: '' }],
  ])
}

/** What is on the list, in the order it was added. */
export const listed = (items: readonly StoredItem[]) => items.filter((i) => !i.removed)

/** What was taken off lately, newest first, without things that are on the list again. */
export function removedLately(items: readonly StoredItem[]): StoredItem[] {
  const seen = new Set(listed(items).map((i) => i.name))
  const cutoff = daysAgoIso(KEEP_REMOVED_DAYS)
  return items
    .filter((i) => i.removed && i.removed_at > cutoff)
    .sort((a, b) => (a.removed_at < b.removed_at ? 1 : -1))
    .filter(({ name }) => !seen.has(name) && seen.add(name))
}

/** Forgets what can no longer be put back. */
export function forgetOld(): void {
  const cutoff = daysAgoIso(KEEP_REMOVED_DAYS)
  const old = store.all().filter((i) => i.removed && !i.dirty && i.removed_at < cutoff)
  store.forget(old.map((i) => i.id))
}
