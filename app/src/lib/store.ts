/**
 * The list, held in memory so that every tap shows at once. The phone's storage follows behind: on
 * an iPhone one write can take longer than a tap should.
 */
import { db, getMeta } from './db'
import type { StoredItem } from './types'

/** Where the last sync ended. */
export interface Position {
  cursor: number | null
  server_id: string | null
}

let items: readonly StoredItem[] = []
let position: Position = { cursor: null, server_id: null }
let saving: Promise<unknown> = Promise.resolve()
const listeners = new Set<() => void>()

/** `subscribe` and `all` plug into React's useSyncExternalStore. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Every item this phone knows, removed ones too, in the order they were added. */
export const all = (): readonly StoredItem[] => items

export const get = (id: string): StoredItem | undefined => items.find((item) => item.id === id)

export const getPosition = (): Position => position

/** Reads what was saved. Needed once, before the first screen. */
export async function load(): Promise<void> {
  const [stored, cursor, server_id] = await Promise.all([
    db.items.toArray(),
    getMeta<number>('cursor'),
    getMeta<string>('server_id'),
  ])
  position = { cursor: cursor ?? null, server_id: server_id ?? null }
  show(stored)
}

function show(next: StoredItem[]): void {
  items = next.sort((a, b) => (a.created_at + a.id < b.created_at + b.id ? -1 : 1))
  listeners.forEach((listener) => listener())
}

/** Adds or replaces items, and moves the position in the same save so that they never disagree. */
export function put(changed: StoredItem[], next: Position = position): void {
  const byId = new Map(items.map((item) => [item.id, item]))
  for (const item of changed) byId.set(item.id, item)
  position = next
  if (changed.length > 0) show([...byId.values()])
  save(async () => {
    await db.items.bulkPut(changed)
    await db.meta.bulkPut([
      { key: 'cursor', value: next.cursor },
      { key: 'server_id', value: next.server_id },
    ])
  })
}

export function forget(ids: string[]): void {
  if (ids.length === 0) return
  show(items.filter((item) => !ids.includes(item.id)))
  save(() => db.items.bulkDelete(ids))
}

function save(write: () => Promise<void>): void {
  saving = saving
    .then(() => db.transaction('rw', db.items, db.meta, write))
    // Full or broken storage: the list still works, and the server gets it all the same.
    .catch(() => undefined)
}

/** Resolves once everything so far is in the phone's storage. */
export const saved = (): Promise<unknown> => saving
