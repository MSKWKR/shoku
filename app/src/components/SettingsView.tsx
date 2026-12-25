import { useState } from 'react'
import { MAX_PERSON, type Settings, type TextSize } from '../lib/settings'
import { checkCode, type SyncProblem } from '../lib/sync'
import { Lid } from './parts'

const OOPS = {
  unauthorized: '家庭密碼不對，請再貼一次',
  unreachable: '連不到家裡的伺服器。請看看 Tailscale 有沒有打開',
  server: '家裡的伺服器有問題，請等一下再試',
}
const SIZES: [TextSize, string][] = [
  [1, '大'],
  [2, '更大'],
  [3, '最大'],
]

interface Props {
  settings: Settings
  onSize: (size: TextSize) => void
  onSave: (settings: { code: string; person: string }) => Promise<void>
  /** Missing on the first start, when there is nothing to go back to. */
  onBack?: () => void
}

export function SettingsView({ settings, onSize, onSave, onBack }: Props) {
  const [code, setCode] = useState(settings.code)
  const [person, setPerson] = useState(settings.person)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SyncProblem>(null)

  async function save() {
    const next = { code: code.trim(), person: person.trim() }
    setBusy(true)
    // Changing only the name must also work away from home.
    const found = next.code === settings.code ? null : await checkCode(next.code)
    setProblem(found)
    if (!found) await onSave(next)
    setBusy(false)
  }

  return (
    <>
      <Lid title={onBack ? '設定' : '第一次使用'} />
      <form
        className="scroll pad"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <label>
          這是誰的手機？
          <input
            className="field"
            type="text"
            maxLength={MAX_PERSON}
            autoComplete="off"
            placeholder="例如：媽媽"
            value={person}
            onChange={(event) => setPerson(event.target.value)}
          />
        </label>
        <label>
          家庭密碼
          <input
            className="field"
            type="password"
            autoComplete="off"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <fieldset className="sizes">
          <legend>字要多大？</legend>
          <div>
            {SIZES.map(([size, text]) => (
              <button
                key={size}
                type="button"
                aria-pressed={settings.size === size}
                style={{ fontSize: `${1.2 + size * 0.4}rem` }}
                onClick={() => onSize(size)}
              >
                {text}
              </button>
            ))}
          </div>
        </fieldset>
        {problem && (
          <p className="oops" role="alert">
            {OOPS[problem]}
          </p>
        )}
        <button className="big" disabled={busy || !code.trim() || !person.trim()}>
          {busy ? '請等一下…' : onBack ? '存起來' : '開始用'}
        </button>
        {onBack && (
          <button type="button" className="big plain" onClick={onBack}>
            回上一頁
          </button>
        )}
      </form>
    </>
  )
}
