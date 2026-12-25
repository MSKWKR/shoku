import type { Look } from '../lib/photo'
import { Lid } from './parts'

const WORDS = {
  looking: '正在看照片…',
  named: '這是不是',
  unsure: '看不出來是什麼',
  offline: '沒有連線，現在不能看照片',
  unavailable: '現在沒辦法看照片',
  broken: '這張照片打不開',
}

interface Props {
  look: Look
  /** Only on this screen: the photo is gone once it is left. */
  picture: string | null
  onAdd: (name: string) => void
  onAgain: () => void
  onType: () => void
  onBack: () => void
}

export function PhotoView({ look, picture, onAdd, onAgain, onType, onBack }: Props) {
  const named = look.state === 'named'
  return (
    <>
      <Lid title="拍照" />
      <div className="scroll pad talk">
        {picture && <img className="snap" src={picture} alt="" />}
        <p className="say" role="status">
          {WORDS[look.state]}
        </p>
        {named && (
          <>
            <p className="heard">{look.name}</p>
            <button className="big" onClick={() => onAdd(look.name)}>
              對，加進清單
            </button>
          </>
        )}
        {look.state !== 'looking' && (
          <>
            <button className={named ? 'big plain' : 'big'} onClick={onType}>
              {named ? '不對，我來打字' : '打字'}
            </button>
            {look.state !== 'offline' && (
              <button className="big plain" onClick={onAgain}>
                再拍一次
              </button>
            )}
          </>
        )}
        <button className="big plain" onClick={onBack}>
          回上一頁
        </button>
      </div>
    </>
  )
}
