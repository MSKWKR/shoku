import { KEEP_REMOVED_DAYS } from '../lib/items'
import type { StoredItem } from '../lib/types'
import { Lid } from './parts'
import { Picture } from './Picture'

interface Props {
  items: StoredItem[]
  onPutBack: (item: StoredItem) => void
}

export function RemovedView({ items, onPutBack }: Props) {
  return (
    <>
      <Lid title="找回拿掉的" />
      <div className="scroll">
        {items.length === 0 && (
          <div className="empty">
            <strong>這裡是空的</strong>
            從清單拿掉的東西，會在這裡留 {KEEP_REMOVED_DAYS} 天
          </div>
        )}
        <ul>
          {items.map((item) => (
            <li key={item.id} className="was">
              <Picture name={item.name} />
              <span className="words">
                <span className="name">{item.name}</span>
              </span>
              <button
                className="edit"
                aria-label={`把${item.name}放回清單`}
                onClick={() => onPutBack(item)}
              >
                放回去
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}
