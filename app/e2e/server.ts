import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createHttpServer, type Server } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import type { Item } from '../src/lib/types'
import { APP_DIR } from './env'

const SERVER_DIR = fileURLToPath(new URL('../../server', import.meta.url))

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

/** Answers every photo the same way, in place of Anthropic. */
class FakeClaude {
  answer = { sure: true, name: '醬油' }
  calls = 0
  private readonly server: Server = createHttpServer((request, response) => {
    request.resume().on('end', () => {
      this.calls++
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify({
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-haiku-5-5',
          content: [{ type: 'text', text: JSON.stringify(this.answer) }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      )
    })
  })

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }
}

/** The real server with its own database and port, so a test can stop, restart or wipe it. */
export class ApiServer {
  readonly token = randomBytes(32).toString('hex')
  readonly claude = new FakeClaude()
  private child: ChildProcess | null = null
  private log = ''

  private constructor(
    private readonly dir: string,
    private readonly port: number,
  ) {}

  static async create(): Promise<ApiServer> {
    const dir = await mkdtemp(join(tmpdir(), 'shoku-e2e-'))
    const server = new ApiServer(dir, await freePort())
    await server.claude.start()
    return server
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  async start(): Promise<void> {
    const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('SHOKU_'))
    const child = spawn(
      'uv',
      [
        ...['run', '--frozen', 'uvicorn', '--factory', 'shoku.main:create_app'],
        ...['--host', '127.0.0.1', '--port', String(this.port)],
      ],
      {
        cwd: SERVER_DIR,
        // Its own process group, so stopping it also stops the Python process under uv.
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...Object.fromEntries(inherited),
          NO_PROXY: '127.0.0.1,localhost',
          SHOKU_TOKEN: this.token,
          SHOKU_APP_DIR: APP_DIR,
          SHOKU_DB_PATH: join(this.dir, 'shoku.db'),
          SHOKU_ANTHROPIC_API_KEY: 'fake-key',
          ANTHROPIC_BASE_URL: this.claude.url,
        },
      },
    )
    this.child = child
    this.log = ''
    const keep = (chunk: Buffer) => (this.log += chunk)
    child.stdout!.on('data', keep)
    child.stderr!.on('data', keep)
    await expect
      .poll(
        async () => {
          if (child.exitCode !== null) throw new Error(`The server exited:\n${this.log}`)
          return fetch(`${this.url}/health`).then(
            (response) => response.status,
            () => 0,
          )
        },
        { timeout: 60_000, intervals: [100] },
      )
      .toBe(200)
  }

  async stop(): Promise<void> {
    const child = this.child
    if (!child) return
    this.child = null
    if (child.exitCode === null && child.signalCode === null) {
      const closed = new Promise((resolve) => child.once('close', resolve))
      process.kill(-child.pid!, 'SIGTERM')
      await closed
    }
  }

  /** Comes back on the same address with an empty database, as after a lost data directory. */
  async replaceDatabase(): Promise<void> {
    await this.stop()
    for (const suffix of ['', '-wal', '-shm']) {
      await rm(join(this.dir, `shoku.db${suffix}`), { force: true })
    }
    await this.start()
  }

  async destroy(): Promise<void> {
    await this.stop()
    await this.claude.stop()
    await rm(this.dir, { recursive: true, force: true })
  }

  /** Everything the server holds that is on the list, by name, in the order it was added. */
  async list(): Promise<Record<string, Item>> {
    const response = await fetch(`${this.url}/api/v1/sync`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes: { items: [] } }),
    })
    if (!response.ok) throw new Error(`The server answered ${response.status}`)
    const { changes } = (await response.json()) as { changes: { items: Item[] } }
    const items = changes.items
      .filter((i) => !i.removed)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
    return Object.fromEntries(items.map((i) => [i.name, i]))
  }
}
