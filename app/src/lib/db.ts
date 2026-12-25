import Dexie, { type Table } from 'dexie'
import type { StoredItem } from './types'

interface MetaRow {
  key: string
  value: unknown
}

class ShokuDb extends Dexie {
  items!: Table<StoredItem, string>
  meta!: Table<MetaRow, string>

  constructor() {
    super('shoku')
    this.version(1).stores({
      items: 'id, dirty, naming',
      photos: 'id, uploaded',
      meta: 'key',
    })
    // Photos are no longer kept, nor are items that were only a photo.
    this.version(2)
      .stores({ items: 'id', photos: null })
      .upgrade((tx) =>
        tx
          .table('items')
          .toCollection()
          .modify((item, ref) => {
            if (item.name) {
              delete item.photo
              delete item.naming
            } else {
              delete (ref as { value?: unknown }).value
            }
          }),
      )
  }
}

export const db = new ShokuDb()

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}
