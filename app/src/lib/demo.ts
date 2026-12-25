// The public test page only (`vite build --mode demo`): the real app with a pretend server in the
// phone's memory. Nothing leaves the phone, any family code works, and photos get made-up names.
import { nowIso } from './clock'
import { FakeServer, makeItem } from './testing'

const DELAY = 300
const LOOKING = 1500
const VISIT = 25_000
const LOOKS = [
  { status: 'named', name: '醬油' },
  { status: 'unsure', name: '' },
]

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function startDemo(): void {
  const server = new FakeServer()
  let photos = 0
  const real = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return real(input, init)
    const photo = input.endsWith('/photo-name')
    if (photo) server.naming = LOOKS[photos++ % LOOKS.length]
    await wait(photo ? LOOKING : DELAY)
    return server.fetch(input, init)
  }

  // Someone else in the family adds something, to see what that looks like.
  setTimeout(() => {
    const at = nowIso()
    const name = '優格'
    if ([...server.items.values()].some(({ item }) => item.name === name && !item.removed)) return
    const times = { name_at: at, qty_at: at, done_at: at, removed_at: at, created_at: at }
    server.put(makeItem({ name, added_by: '小明', ...times }))
  }, VISIT)

  const note = document.createElement('p')
  note.textContent = '測試版：家庭密碼隨便打'
  note.style.cssText =
    'position:fixed;z-index:9;top:env(safe-area-inset-top);left:50%;translate:-50%;margin:0;' +
    'padding:0 .6rem;font-size:.75rem;background:#fff;color:#000;pointer-events:none;' +
    'border-radius:0 0 .5rem .5rem;white-space:nowrap'
  document.body.append(note)
}
