import Dexie, { type Table } from 'dexie'
import type { StoredItem, StoredPhoto } from './types'

interface MetaRow {
  key: string
  value: unknown
}

class ShokuDb extends Dexie {
  items!: Table<StoredItem, string>
  photos!: Table<StoredPhoto, string>
  meta!: Table<MetaRow, string>

  constructor() {
    super('shoku')
    this.version(1).stores({
      items: 'id, dirty, naming',
      photos: 'id, uploaded',
      meta: 'key',
    })
  }
}

export const db = new ShokuDb()

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}
