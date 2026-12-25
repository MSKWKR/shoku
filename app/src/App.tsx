import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { AddView } from './components/AddView'
import { EditView } from './components/EditView'
import { ListView } from './components/ListView'
import { Foot, UndoBar } from './components/parts'
import { PhotoView } from './components/PhotoView'
import { RemovedView } from './components/RemovedView'
import { SettingsView } from './components/SettingsView'
import { TalkView } from './components/TalkView'
import { TypeView } from './components/TypeView'
import { useSingleTaps } from './components/useTaps'
import { useUpdates } from './components/useUpdates'
import * as items from './lib/items'
import type { Undo } from './lib/items'
import { nameOf, shrinkPhoto, type Look } from './lib/photo'
import { getSettings, saveSettings } from './lib/settings'
import { listen, type Talk } from './lib/speech'
import * as store from './lib/store'
import { getProblem, requestSync, subscribe, syncNow } from './lib/sync'

type View =
  | { name: 'list' | 'add' | 'type' | 'talk' | 'photo' | 'removed' | 'settings' }
  | { name: 'edit' | 'rename'; id: string }

const POLL = 10_000

export default function App() {
  const settings = useLiveQuery(getSettings)
  const everything = useSyncExternalStore(store.subscribe, store.all)
  const problem = useSyncExternalStore(subscribe, getProblem)
  const [view, setView] = useState<View>({ name: 'list' })
  const [undo, setUndo] = useState<Undo | null>(null)
  const [dropped, setDropped] = useState<string | null>(null)
  const [talk, setTalk] = useState<Talk>({ state: 'wait', text: '' })
  const [look, setLook] = useState<Look>({ state: 'looking' })
  const [picture, setPicture] = useState<string | null>(null)
  // Counts photos, so that a late answer to an earlier one is ignored.
  const photos = useRef(0)
  const stopTalk = useRef<(() => void) | null>(null)
  const camera = useRef<HTMLInputElement>(null)
  useUpdates()
  useSingleTaps()

  useEffect(() => {
    const run = () => {
      if (document.visibilityState === 'visible') void syncNow()
    }
    run()
    items.forgetOld()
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

  const person = settings?.person ?? ''
  /** Offers to undo a change and sends it. The change itself already shows. */
  const did = useCallback((done: Undo | null) => {
    if (done) setUndo(done)
    requestSync()
  }, [])
  const toggle = useCallback(
    (id: string) => {
      setDropped(id)
      did(items.toggleBought(id, person))
    },
    [did, person],
  )
  const edit = useCallback((id: string) => setView({ name: 'edit', id }), [])

  if (!settings) return null
  const { code } = settings
  const list = items.listed(everything)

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

  function go(next: View) {
    // iPhones open the keyboard only if the focus moves during the tap itself.
    flushSync(() => setView(next))
    if (next.name === 'type' || next.name === 'rename') {
      document.querySelector<HTMLInputElement>('.field')?.focus()
    }
  }

  const goList = () => {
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
    const turn = ++photos.current
    const show = (next: Look) => {
      if (photos.current === turn) setLook(next)
    }
    dropPicture()
    show({ state: 'looking' })
    setView({ name: 'photo' })
    try {
      const jpeg = await shrinkPhoto(file)
      if (photos.current !== turn) return
      setPicture(URL.createObjectURL(jpeg))
      show(await nameOf(code, jpeg))
    } catch {
      show({ state: 'broken' })
    }
  }

  function dropPicture() {
    if (picture) URL.revokeObjectURL(picture)
    setPicture(null)
  }

  function leavePhoto(next: View) {
    photos.current++
    dropPicture()
    go(next)
  }

  const item = 'id' in view ? list.find(({ id }) => id === view.id) : undefined
  // Someone else may have taken off the item that is open here.
  const shown = 'id' in view && !item ? 'list' : view.name
  const undoBar = (
    <UndoBar
      undo={undo}
      onUndo={() => {
        if (undo) items.undo(undo)
        requestSync()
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
            dropped={dropped}
            onToggle={toggle}
            onEdit={edit}
            onTidy={(ids) => did(items.clearBought(ids))}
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
            onAdd={(name) => did(items.addItem(name, person))}
          />
          {undoBar}
          <Foot onClick={goList}>好了，看清單</Foot>
        </>
      )}

      {shown === 'type' && (
        <TypeView
          renaming={null}
          onDone={(name) => {
            did(items.addItem(name, person))
            go({ name: 'add' })
          }}
          onBack={() => go({ name: 'add' })}
        />
      )}

      {shown === 'talk' && (
        <TalkView
          talk={talk}
          onAdd={(name) => {
            did(items.addItem(name, person))
            leaveTalk({ name: 'add' })
          }}
          onAgain={startTalk}
          onType={() => leaveTalk({ name: 'type' })}
          onBack={() => leaveTalk({ name: 'add' })}
        />
      )}

      {shown === 'photo' && (
        <PhotoView
          look={look}
          picture={picture}
          onAdd={(name) => {
            did(items.addItem(name, person))
            leavePhoto({ name: 'add' })
          }}
          onAgain={() => camera.current?.click()}
          onType={() => leavePhoto({ name: 'type' })}
          onBack={() => leavePhoto({ name: 'add' })}
        />
      )}

      {shown === 'edit' && item && (
        <>
          <EditView
            item={item}
            onQty={(by) => {
              setUndo(null)
              items.changeQty(item.id, by)
              requestSync()
            }}
            onRename={() => go({ name: 'rename', id: item.id })}
            onRemove={() => {
              did(items.removeItem(item))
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
            did(items.rename(item.id, name))
            go({ name: 'edit', id: item.id })
          }}
          onBack={() => go({ name: 'edit', id: item.id })}
        />
      )}

      {shown === 'removed' && (
        <>
          <RemovedView
            items={items.removedLately(everything)}
            onPutBack={(gone) => did(items.putBack(gone))}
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
