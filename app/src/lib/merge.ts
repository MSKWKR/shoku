import type { Item } from './types'

const GROUPS = [
  { at: 'name_at', fields: ['name'] },
  { at: 'qty_at', fields: ['qty'] },
  { at: 'done_at', fields: ['done', 'done_by'] },
  { at: 'removed_at', fields: ['removed'] },
] as const

/** The server's version, except for what was changed here later. */
export function merge(local: Item, server: Item): { item: Item; ahead: boolean } {
  const item: Record<string, unknown> = { ...pickItem(server) }
  let ahead = false
  for (const { at, fields } of GROUPS) {
    if (local[at] > server[at]) {
      ahead = true
      for (const field of [at, ...fields]) item[field] = local[field]
    }
  }
  return { item: item as unknown as Item, ahead }
}

export function sameVersion(a: Item, b: Item): boolean {
  return GROUPS.every(({ at }) => a[at] === b[at])
}

/** Leaves out what only this phone knows. */
export function pickItem(i: Item): Item {
  return {
    id: i.id,
    name: i.name,
    name_at: i.name_at,
    qty: i.qty,
    qty_at: i.qty_at,
    done: i.done,
    done_by: i.done_by,
    done_at: i.done_at,
    removed: i.removed,
    removed_at: i.removed_at,
    photo: i.photo,
    added_by: i.added_by,
    created_at: i.created_at,
  }
}
