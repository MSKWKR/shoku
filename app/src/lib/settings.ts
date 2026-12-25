import { db, getMeta, setMeta } from './db'

export const MAX_PERSON = 20

export type TextSize = 1 | 2 | 3

export interface Settings {
  /** The family code: the server's token. */
  code: string
  /** Whose phone this is, shown to the others. */
  person: string
  size: TextSize
}

export async function getSettings(): Promise<Settings> {
  return db.transaction('r', db.meta, async () => ({
    code: (await getMeta<string>('code')) ?? '',
    person: (await getMeta<string>('person')) ?? '',
    size: (await getMeta<TextSize>('size')) ?? 1,
  }))
}

/** Saves only the fields given. */
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    for (const [key, value] of Object.entries(patch)) await setMeta(key, value)
  })
}
