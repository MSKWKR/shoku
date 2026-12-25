import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { label } from '../lib/items'
import type { SyncProblem } from '../lib/sync'
import type { StoredItem } from '../lib/types'
import { BasketFront, BasketHandle, Check } from './icons'
import { Picture } from './Picture'

const TROUBLE = {
  unreachable: '沒有連線，先記在這支手機',
  server: '家裡的伺服器有問題，先記在這支手機',
  unauthorized: '家庭密碼不對，請到最下面的「設定」',
}

interface Props {
  items: StoredItem[]
  person: string
  problem: SyncProblem
  /** The item to show right away: a photo that was just taken. */
  fresh: string | null
  /** The item that was ticked last, which falls into the basket. */
  dropped: string | null
  onToggle: (id: string) => void
  onEdit: (id: string) => void
  onTidy: (ids: string[]) => void
  onRemoved: () => void
  onSettings: () => void
}

export function ListView(props: Props) {
  const { items, person, problem, fresh, dropped } = props
  // Whatever appears while the list is open was added by someone else, and lights up.
  const [known] = useState(() => new Set(items.map((item) => item.id)))
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (fresh) {
      list.current?.querySelector(`[data-id="${fresh}"]`)?.scrollIntoView({ block: 'nearest' })
    }
  }, [fresh])

  const bought = items.filter((item) => item.done)
  const left = items.length - bought.length
  return (
    <>
      <header className="lid top">
        <div>
          <h1>買菜清單</h1>
          <p className="left">
            {left ? `還有 ${left} 樣要買` : items.length ? '都買齊了' : '沒有要買的'}
          </p>
          {problem && <p className="trouble">{TROUBLE[problem]}</p>}
        </div>
        <Basket bought={bought} dropped={dropped} />
      </header>
      <div className="scroll">
        {items.length === 0 ? (
          <div className="empty">
            <strong>清單是空的</strong>
            按下面的「加東西」，把要買的放進來
          </div>
        ) : (
          <ul ref={list}>
            {items.map((item) => (
              <Row
                key={item.id}
                item={item}
                person={person}
                fresh={item.id === fresh || !known.has(item.id)}
                onToggle={() => props.onToggle(item.id)}
                onEdit={() => props.onEdit(item.id)}
              />
            ))}
          </ul>
        )}
        <div className="tidy">
          {bought.length > 0 && (
            <button className="big plain" onClick={() => props.onTidy(bought.map((i) => i.id))}>
              收掉買好的東西
            </button>
          )}
          <div className="links">
            <button onClick={props.onRemoved}>找回拿掉的</button>
            <button onClick={props.onSettings}>設定</button>
          </div>
        </div>
      </div>
    </>
  )
}

interface RowProps {
  item: StoredItem
  person: string
  fresh: boolean
  onToggle: () => void
  onEdit: () => void
}

function Row({ item, person, fresh, onToggle, onEdit }: RowProps) {
  const notes = []
  if (item.qty > 1) notes.push(`數量 ${item.qty}`)
  if (item.naming && !item.name) notes.push('正在看照片…')
  if (item.done && item.done_by && item.done_by !== person) notes.push(`${item.done_by}買到了`)
  else if (item.added_by && item.added_by !== person) notes.push(`${item.added_by}加的`)
  return (
    <li className={`row${item.done ? ' done' : ''}${fresh ? ' fresh' : ''}`} data-id={item.id}>
      <button className="tick" role="checkbox" aria-checked={!!item.done} onClick={onToggle}>
        <span className="box">
          <Check />
        </span>
        <Picture item={item} />
        <span className="words">
          <span className="name">{item.name || '看照片'}</span>
          {notes.length > 0 && <span className="note">{notes.join('，')}</span>}
        </span>
      </button>
      <button className="edit" aria-label={`修改${label(item)}`} onClick={onEdit}>
        修改
      </button>
    </li>
  )
}

const TILT = [-14, 9, -5, 12, -8]

/** What has been bought lies in the basket: the last five things. */
function Basket({ bought, dropped }: { bought: StoredItem[]; dropped: string | null }) {
  const goods = [...bought].sort((a, b) => (a.done_at < b.done_at ? -1 : 1)).slice(-5)
  return (
    <div className="basket" aria-hidden="true">
      <BasketHandle />
      <div className="goods">
        {goods.map((item, n) => (
          <Picture
            key={item.id}
            item={item}
            drop={item.id === dropped}
            style={{ '--x': (n + 0.5) / goods.length, '--r': `${TILT[n]}deg` } as CSSProperties}
          />
        ))}
      </div>
      <BasketFront />
    </div>
  )
}
