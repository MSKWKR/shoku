import { ApiError, call, postJson, type ApiErrorKind } from './api'
import { bumpIso } from './clock'
import { db, getMeta, setMeta } from './db'
import { cleanName } from './items'
import { merge, pickItem, sameVersion } from './merge'
import { getSettings } from './settings'
import type { Item, StoredItem } from './types'

const BATCH = 500
const DEBOUNCE = 300
// The server waits up to 20 seconds, twice, for the photo's name.
const NAMING_TIMEOUT = 50_000

/** null: the last sync worked. undefined: none has finished yet. */
export type SyncProblem = ApiErrorKind | null | undefined

let problem: SyncProblem
const listeners = new Set<() => void>()

/** `subscribe` and `getProblem` plug into React's useSyncExternalStore. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getProblem(): SyncProblem {
  return problem
}

function setProblem(next: SyncProblem): void {
  problem = next
  listeners.forEach((listener) => listener())
}

interface SyncResponse {
  cursor: number
  server_id: string
  full_resync: boolean
  changes: { items: Item[] }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const STRINGS = ['id', 'name', 'name_at', 'qty_at', 'done_by', 'done_at', 'removed_at'] as const

function isItem(value: unknown): boolean {
  return (
    isRecord(value) &&
    [...STRINGS, 'added_by', 'created_at'].every((key) => typeof value[key] === 'string') &&
    ['qty', 'done', 'removed'].every((key) => Number.isInteger(value[key])) &&
    (value.photo === null || typeof value.photo === 'string')
  )
}

function parseResponse(body: unknown): SyncResponse {
  if (
    isRecord(body) &&
    Number.isInteger(body.cursor) &&
    typeof body.server_id === 'string' &&
    typeof body.full_resync === 'boolean' &&
    isRecord(body.changes) &&
    Array.isArray(body.changes.items) &&
    body.changes.items.every(isItem)
  ) {
    return body as unknown as SyncResponse
  }
  throw new ApiError('server')
}

const dirtyItems = () => db.items.where('dirty').equals(1).toArray()

/**
 * Stores one response. A full resync request makes everything here dirty (in the same transaction,
 * so a crash cannot lose it). If it is refused, the old cursor and server id are kept, so that a
 * different server asks again.
 */
async function apply(response: SyncResponse, sent: StoredItem[], refused: boolean): Promise<void> {
  await db.transaction('rw', db.items, db.photos, db.meta, async () => {
    for (const item of sent) {
      const local = await db.items.get(item.id)
      // Changed again while the request was under way: that still has to be sent.
      if (local && sameVersion(local, item)) await db.items.update(item.id, { dirty: 0 })
    }
    const pulled = response.changes.items
    const locals = await db.items.bulkGet(pulled.map((item) => item.id))
    await db.items.bulkPut(
      pulled.map((server, index): StoredItem => {
        const local = locals[index]
        if (!local) return { ...pickItem(server), dirty: 0, naming: 0 }
        const { item, ahead } = merge(local, server)
        return { ...item, dirty: ahead ? 1 : 0, naming: item.name ? 0 : (local.naming ?? 0) }
      }),
    )
    if (!refused) {
      await setMeta('cursor', response.cursor)
      await setMeta('server_id', response.server_id)
    }
    if (response.full_resync) {
      await db.items.toCollection().modify({ dirty: 1 })
      await db.photos.toCollection().modify({ uploaded: 0 })
    }
  })
}

/** Before the items, so that nobody gets an item whose photo is not there yet. */
async function uploadPhotos(code: string): Promise<void> {
  for (const photo of await db.photos.where('uploaded').equals(0).toArray()) {
    try {
      await call(
        code,
        `/api/v1/photos/${photo.id}`,
        { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: photo.jpeg },
        async () => undefined,
      )
    } catch (error) {
      // The server will never take this one; the item itself must still get through.
      const hopeless = error instanceof ApiError && [413, 415, 422].includes(error.status)
      if (!hopeless) throw error
    }
    await db.photos.update(photo.id, { uploaded: 1 })
  }
}

/** Sends everything that changed here and fetches what changed elsewhere. */
async function exchange(code: string): Promise<void> {
  await uploadPhotos(code)
  let queue = await dirtyItems()
  let resynced = false
  do {
    const sent = queue.splice(0, BATCH)
    const body = {
      since: (await getMeta<number>('cursor')) ?? null,
      server_id: (await getMeta<string>('server_id')) ?? null,
      changes: { items: sent.map(pickItem) },
    }
    const response = parseResponse(await postJson(code, '/api/v1/sync', body))
    await apply(response, sent, resynced && response.full_resync)
    if (response.full_resync) {
      // One resync per run; a second one waits for the next run.
      if (resynced) return requestSync()
      resynced = true
      await uploadPhotos(code)
      queue = await dirtyItems()
    }
  } while (queue.length > 0)
}

/** Checks a family code before it is saved. */
export async function checkCode(code: string): Promise<SyncProblem> {
  try {
    const body = { since: null, server_id: null, changes: { items: [] } }
    parseResponse(await postJson(code, '/api/v1/sync', body))
    return null
  } catch (error) {
    return error instanceof ApiError ? error.kind : 'server'
  }
}

let running: Promise<void> | null = null
let again = false

/** Runs a sync, or joins the running one and asks it for one more pass. Never rejects. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        const { code } = await getSettings()
        if (!code) return
        await exchange(code)
        void photoWork(code)
      } while (again)
      setProblem(null)
    } catch (error) {
      setProblem(error instanceof ApiError ? error.kind : 'server')
    } finally {
      running = null
    }
  })()
  return running
}

let timer: ReturnType<typeof setTimeout> | undefined

/** `syncNow` in a moment, for after a change. */
export function requestSync(): void {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), DEBOUNCE)
}

let photoRun: Promise<void> | null = null

/** Names and fetches photos beside the sync, so that a slow one never delays a tick. */
export function photoWork(code: string): Promise<void> {
  photoRun ??= (async () => {
    try {
      await Promise.all([namePhotos(code), fetchPhotos(code)])
    } catch {
      // The next sync tries again, and reports the problem if there still is one.
    } finally {
      photoRun = null
    }
  })()
  return photoRun
}

async function namePhotos(code: string): Promise<void> {
  const waiting = await db.items
    .where('naming')
    .above(0)
    .filter((item) => !!item.photo && !item.name && !item.removed)
    .toArray()
  for (const { id, photo } of waiting) {
    let answer: unknown
    try {
      answer = await postJson(code, `/api/v1/photos/${photo}/name`, {}, NAMING_TIMEOUT)
    } catch (error) {
      if (!(error instanceof ApiError && error.kind === 'server')) throw error
    }
    const status = isRecord(answer) ? answer.status : 'later'
    const name = isRecord(answer) && typeof answer.name === 'string' ? cleanName(answer.name) : ''
    await db.transaction('rw', db.items, async () => {
      const item = await db.items.get(id)
      // Someone wrote a name in the meantime: theirs stays.
      if (!item?.naming || item.name) return
      if (status === 'named' && name) {
        await db.items.update(id, { name, name_at: bumpIso(item.name_at), naming: 0, dirty: 1 })
      } else {
        await db.items.update(id, { naming: status === 'later' ? item.naming - 1 : 0 })
      }
    })
    if (status === 'named') requestSync()
  }
}

/** Photos the server does not have (any more). */
const missing = new Set<string>()

async function fetchPhotos(code: string): Promise<void> {
  const have = new Set(await db.photos.toCollection().primaryKeys())
  const items = await db.items.filter((item) => !!item.photo && !item.removed).toArray()
  for (const { photo } of items) {
    if (!photo || have.has(photo) || missing.has(photo)) continue
    try {
      const jpeg = await call(code, `/api/v1/photos/${photo}`, {}, (r) => r.arrayBuffer())
      await db.photos.put({ id: photo, jpeg, uploaded: 1 })
    } catch (error) {
      if (!(error instanceof ApiError && error.kind === 'server')) throw error
      if (error.status === 404) missing.add(photo)
    }
  }
}
