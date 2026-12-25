import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { AddView } from './components/AddView'
import { EditView } from './components/EditView'
import { ListView } from './components/ListView'
import { Foot, UndoBar } from './components/parts'
import { RemovedView } from './components/RemovedView'
import { SettingsView } from './components/SettingsView'
import { TalkView } from './components/TalkView'
import { TypeView } from './components/TypeView'
import { useUpdates } from './components/useUpdates'
import * as items from './lib/items'
import type { Undo } from './lib/items'
import { shrinkPhoto } from './lib/photo'
import { getSettings, saveSettings } from './lib/settings'
import { listen, type Talk } from './lib/speech'
import { getProblem, requestSync, subscribe, syncNow } from './lib/sync'

type View =
  | { name: 'list' | 'add' | 'type' | 'talk' | 'removed' | 'settings' }
  | { name: 'edit' | 'rename'; id: string }

const POLL = 10_000
// Shaky hands often tap twice: the same thing again within this time does not count.
const DOUBLE_TAP = 700

export default function App() {
  const settings = useLiveQuery(getSettings)
  const list = useLiveQuery(items.listItems)
  const problem = useSyncExternalStore(subscribe, getProblem)
  const [view, setView] = useState<View>({ name: 'list' })
  const [undo, setUndo] = useState<Undo | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [dropped, setDropped] = useState<string | null>(null)
  const [talk, setTalk] = useState<Talk>({ state: 'wait', text: '' })
  const lastTap = useRef({ key: '', at: -Infinity })
  const stopTalk = useRef<(() => void) | null>(null)
  const camera = useRef<HTMLInputElement>(null)
  useUpdates()

  useEffect(() => {
    const run = () => {
      if (document.visibilityState === 'visible') void syncNow()
    }
    run()
    void items.forgetOld()
    void navigator.storage?.persist?.().catch(() => undefined)
    const timer = setInterval(run, POLL)
    document.addEventListener('visibilitychange', run)
    window.addEventListener('online', run)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
      window.removeEventListener('online', run)
    }
  }, [])

  const size = settings?.size
  useEffect(() => {
    if (size) document.documentElement.dataset.size = String(size)
  }, [size])

  if (!settings || !list) return null
  const { code, person } = settings

  if (!code || !person) {
    return (
      <main className="view">
        <SettingsView
          settings={settings}
          onSize={(next) => void saveSettings({ size: next })}
          onSave={async (next) => {
            await saveSettings(next)
            await syncNow()
          }}
        />
      </main>
    )
  }

  function repeated(key: string): boolean {
    const at = performance.now()
    if (lastTap.current.key === key && at - lastTap.current.at < DOUBLE_TAP) return true
    lastTap.current = { key, at }
    return false
  }

  /** Runs a change, offers to undo it and sends it. */
  async function act(change: Promise<Undo | null>) {
    const done = await change
    if (done) setUndo(done)
    requestSync()
  }

  function go(next: View) {
    // iPhones open the keyboard only if the focus moves during the tap itself.
    flushSync(() => setView(next))
    if (next.name === 'type' || next.name === 'rename') {
      document.querySelector<HTMLInputElement>('.field')?.focus()
    }
  }

  const goList = () => {
    setFresh(null)
    setDropped(null)
    go({ name: 'list' })
  }

  function startTalk() {
    stopTalk.current?.()
    stopTalk.current = listen(setTalk)
  }

  function leaveTalk(next: View) {
    stopTalk.current?.()
    stopTalk.current = null
    go(next)
  }

  async function takePhoto(file: File) {
    try {
      const added = await items.addPhoto(await shrinkPhoto(file), person)
      setUndo(added.undo)
      setFresh(added.id)
      setView({ name: 'list' })
      requestSync()
    } catch {
      setUndo({ text: '這張照片打不開，請再拍一次', steps: [] })
    }
  }

  const item = 'id' in view ? list.find(({ id }) => id === view.id) : undefined
  // Someone else may have taken off the item that is open here.
  const shown = 'id' in view && !item ? 'list' : view.name
  const undoBar = (
    <UndoBar
      undo={undo}
      onUndo={() => {
        if (undo) void items.undo(undo).then(requestSync)
        setUndo(null)
        setDropped(null)
      }}
    />
  )

  return (
    <main className="view">
      {shown === 'list' && (
        <>
          <ListView
            items={list}
            person={person}
            problem={problem}
            fresh={fresh}
            dropped={dropped}
            onToggle={(id) => {
              if (repeated(id)) return
              setDropped(id)
              void act(items.toggleBought(id, person))
            }}
            onEdit={(id) => go({ name: 'edit', id })}
            onTidy={(ids) => {
              if (!repeated('tidy')) void act(items.clearBought(ids))
            }}
            onRemoved={() => {
              setUndo(null)
              go({ name: 'removed' })
            }}
            onSettings={() => go({ name: 'settings' })}
          />
          {undoBar}
          <Foot
            onClick={() => {
              setUndo(null)
              go({ name: 'add' })
            }}
          >
            ＋ 加東西
          </Foot>
        </>
      )}

      {shown === 'add' && (
        <>
          <AddView
            wanted={new Set(list.filter((i) => !i.done).map((i) => i.name))}
            onPhoto={() => camera.current?.click()}
            onTalk={() => {
              go({ name: 'talk' })
              startTalk()
            }}
            onType={() => go({ name: 'type' })}
            onAdd={(name) => {
              if (!repeated(name)) void act(items.addItem(name, person))
            }}
          />
          {undoBar}
          <Foot onClick={goList}>好了，看清單</Foot>
        </>
      )}

      {shown === 'type' && (
        <TypeView
          renaming={null}
          onDone={(name) => {
            void act(items.addItem(name, person))
            go({ name: 'add' })
          }}
          onBack={() => go({ name: 'add' })}
        />
      )}

      {shown === 'talk' && (
        <TalkView
          talk={talk}
          onAdd={(name) => {
            void act(items.addItem(name, person))
            leaveTalk({ name: 'add' })
          }}
          onAgain={startTalk}
          onType={() => leaveTalk({ name: 'type' })}
          onBack={() => leaveTalk({ name: 'add' })}
        />
      )}

      {shown === 'edit' && item && (
        <>
          <EditView
            item={item}
            onQty={(by) => {
              setUndo(null)
              void items.changeQty(item.id, by).then(requestSync)
            }}
            onRename={() => go({ name: 'rename', id: item.id })}
            onRemove={() => {
              void act(items.removeItem(item))
              goList()
            }}
          />
          <Foot onClick={goList}>好了</Foot>
        </>
      )}

      {shown === 'rename' && item && (
        <TypeView
          renaming={item.name}
          onDone={(name) => {
            void act(items.rename(item.id, name))
            go({ name: 'edit', id: item.id })
          }}
          onBack={() => go({ name: 'edit', id: item.id })}
        />
      )}

      {shown === 'removed' && (
        <>
          <RemovedView
            onPutBack={(gone) => {
              if (!repeated(gone.id)) void act(items.putBack(gone))
            }}
          />
          {undoBar}
          <Foot onClick={goList}>好了，看清單</Foot>
        </>
      )}

      {shown === 'settings' && (
        <SettingsView
          settings={settings}
          onSize={(next) => void saveSettings({ size: next })}
          onSave={async (next) => {
            await saveSettings(next)
            requestSync()
            goList()
          }}
          onBack={goList}
        />
      )}

      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="拍照"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void takePhoto(file)
        }}
      />
    </main>
  )
}
