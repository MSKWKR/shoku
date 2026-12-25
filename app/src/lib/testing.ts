// For *.test.ts and the test page (demo.ts), never in the real app: an in-memory server that
// follows the sync contract.
import { db } from './db'
import { merge, pickItem } from './merge'
import { load, saved } from './store'
import type { Item, StoredItem } from './types'

export async function resetDb(): Promise<void> {
  await saved()
  await db.delete()
  await db.open()
  await load()
}

const OLD = '2026-01-01T00:00:00.000Z'

export function makeItem(patch: Partial<StoredItem> = {}): StoredItem {
  return {
    id: crypto.randomUUID(),
    name: '雞蛋',
    name_at: OLD,
    qty: 1,
    qty_at: OLD,
    done: 0,
    done_by: '',
    done_at: OLD,
    removed: 0,
    removed_at: OLD,
    added_by: '媽媽',
    created_at: OLD,
    dirty: 0,
    ...patch,
  }
}

interface SyncBody {
  since: number | null
  server_id: string | null
  changes: { items: Item[] }
}

export class FakeServer {
  serverId: string = crypto.randomUUID()
  rev = 0
  items = new Map<string, { item: Item; rev: number }>()
  syncs: SyncBody[] = []
  requests: string[] = []
  naming: unknown = { status: 'named', name: '鮮奶' }
  /** Runs before an answer is returned; lets a test change data or fail in between. */
  during: (request: string) => unknown = () => undefined

  /** Loses everything, as a new server would. */
  replace(): void {
    this.serverId = crypto.randomUUID()
    this.rev = 0
    this.items.clear()
  }

  put(item: Item): void {
    this.items.set(item.id, { item: pickItem(item), rev: ++this.rev })
  }

  fetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const request = `${init.method ?? 'GET'} ${path}`
    this.requests.push(request)
    const answer = this.answer(path, init)
    const override = await this.during(request)
    return override instanceof Response ? override : answer
  }

  private answer(path: string, init: RequestInit): Response {
    if (path === '/api/v1/sync') return Response.json(this.sync(JSON.parse(String(init.body))))
    if (path === '/api/v1/photo-name') return Response.json(this.naming)
    return new Response(null, { status: 404 })
  }

  private sync(body: SyncBody) {
    this.syncs.push(body)
    const { since, server_id, changes } = body
    const foreign = (server_id !== null && server_id !== this.serverId) || (since ?? 0) > this.rev
    const from = foreign ? 0 : (since ?? 0)
    const back = new Set<string>()
    for (const pushed of changes.items) {
      const stored = this.items.get(pushed.id)?.item
      // merge() keeps the second one on a tie, as the server keeps what it has.
      const next = stored ? merge(pushed, stored).item : pushed
      if (JSON.stringify(next) !== JSON.stringify(stored)) this.put(next)
      if (JSON.stringify(next) !== JSON.stringify(pushed)) back.add(pushed.id)
    }
    return {
      cursor: this.rev,
      server_id: this.serverId,
      full_resync: foreign,
      changes: {
        items: [...this.items.values()]
          .filter(({ item, rev }) => rev > from || back.has(item.id))
          .map(({ item }) => item),
      },
    }
  }
}
