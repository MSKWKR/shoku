import { useState } from 'react'
import { KNOWN } from '../lib/catalog'
import { MAX_NAME } from '../lib/items'
import { Lid } from './parts'
import { Picture } from './Picture'

interface Props {
  /** The present name when renaming, or null for a new item. */
  renaming: string | null
  onDone: (name: string) => void
  onBack: () => void
}

export function TypeView({ renaming, onDone, onBack }: Props) {
  const [text, setText] = useState(renaming ?? '')
  const name = text.trim()
  const hits = name ? [...KNOWN.keys()].filter((n) => n.includes(name) && n !== name) : []
  return (
    <>
      <Lid title={renaming === null ? '打字' : '改名字'}>
        <input
          className="field"
          type="text"
          maxLength={MAX_NAME}
          enterKeyHint="done"
          autoComplete="off"
          aria-label="東西的名字"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Return also confirms a word in a Chinese keyboard: 229 is that, in Safari.
            const composing = event.nativeEvent.isComposing || event.keyCode === 229
            if (event.key === 'Enter' && !composing && name) onDone(name)
          }}
        />
      </Lid>
      <div className="scroll pad">
        <div className="hits">
          {hits.slice(0, 3).map((hit) => (
            <button key={hit} onClick={() => onDone(hit)}>
              <Picture item={{ name: hit }} />
              {hit}
            </button>
          ))}
        </div>
        <button className="big" disabled={!name} onClick={() => onDone(name)}>
          {renaming === null ? '加進清單' : '改好了'}
        </button>
        <button className="big plain" onClick={onBack}>
          回上一頁
        </button>
        <p className="tip">不想打字？按鍵盤上的麥克風，也可以用說的。</p>
      </div>
    </>
  )
}
