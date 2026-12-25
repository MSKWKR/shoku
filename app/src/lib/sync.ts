import { ApiError, postJson, type ApiErrorKind } from './api'
import { merge, pickItem, sameVersion } from './merge'
import { getSettings } from './settings'
import * as store from './store'
import type { Item, StoredItem } from './types'

const BATCH = 500
const DEBOUNCE = 300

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
    ['qty', 'done', 'removed'].every((key) => Number.isInteger(value[key]))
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

const dirtyItems = () => store.all().filter((item) => item.dirty)

/**
 * Takes in one response. A full resync request makes everything here dirty. If it is refused, the
 * old position is kept, so that a different server asks again.
 */
function apply(response: SyncResponse, sent: StoredItem[], refused: boolean): void {
  const changed = new Map<string, StoredItem>()
  for (const item of sent) {
    const local = store.get(item.id)
    // Changed again while the request was under way: that still has to be sent.
    if (local && sameVersion(local, item)) changed.set(item.id, { ...local, dirty: 0 })
  }
  for (const server of response.changes.items) {
    const local = store.get(server.id)
    const { item, ahead } = local ? merge(local, server) : { item: pickItem(server), ahead: false }
    changed.set(item.id, { ...item, dirty: ahead ? 1 : 0 })
  }
  if (response.full_resync) {
    for (const item of store.all()) {
      changed.set(item.id, { ...(changed.get(item.id) ?? item), dirty: 1 })
    }
  }
  const { cursor, server_id } = response
  // Most answers bring nothing, and then nothing needs drawing or saving.
  const moved = !refused && cursor !== store.getPosition().cursor
  if (changed.size > 0 || moved || response.full_resync) {
    store.put([...changed.values()], refused ? undefined : { cursor, server_id })
  }
}

/** Sends everything that changed here and fetches what changed elsewhere. */
async function exchange(code: string): Promise<void> {
  let queue = dirtyItems()
  let resynced = false
  do {
    const sent = queue.splice(0, BATCH)
    const { cursor: since, server_id } = store.getPosition()
    const body = {
      since,
      server_id,
      changes: { items: sent.map(pickItem) },
    }
    const response = parseResponse(await postJson(code, '/api/v1/sync', body))
    apply(response, sent, resynced && response.full_resync)
    if (response.full_resync) {
      // One resync per run; a second one waits for the next run.
      if (resynced) return requestSync()
      resynced = true
      queue = dirtyItems()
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
