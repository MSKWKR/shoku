import type { Talk } from '../lib/speech'
import { Mic } from './icons'
import { Lid } from './parts'

const WORDS = {
  wait: '請等一下…',
  live: '請說要買什麼',
  heard: '我聽到的是',
  quiet: '沒有聽到聲音',
  fail: '這裡沒辦法用說的',
}

interface Props {
  talk: Talk
  onAdd: (name: string) => void
  onAgain: () => void
  onType: () => void
  onBack: () => void
}

export function TalkView({ talk: { state, text }, onAdd, onAgain, onType, onBack }: Props) {
  return (
    <>
      <Lid title="用說的" />
      <div className="scroll pad talk">
        <div className={`mic${state === 'live' ? ' live' : ''}`}>
          <Mic />
        </div>
        <p className="say" role="status">
          {WORDS[state]}
        </p>
        {(state === 'live' || state === 'heard') && <p className="heard">{text}</p>}
        {state === 'heard' && (
          <button className="big" onClick={() => onAdd(text)}>
            對，加進清單
          </button>
        )}
        {(state === 'heard' || state === 'quiet') && (
          <button className="big plain" onClick={onAgain}>
            再說一次
          </button>
        )}
        {state === 'fail' && (
          <>
            <p className="say">請改用打字，再按鍵盤上的麥克風</p>
            <button className="big" onClick={onType}>
              打字
            </button>
          </>
        )}
        <button className="big plain" onClick={onBack}>
          回上一頁
        </button>
      </div>
    </>
  )
}
