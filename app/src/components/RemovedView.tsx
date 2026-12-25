import { useLiveQuery } from 'dexie-react-hooks'
import { KEEP_REMOVED_DAYS, listRemoved } from '../lib/items'
import type { StoredItem } from '../lib/types'
import { Lid } from './parts'
import { Picture } from './Picture'

export function RemovedView({ onPutBack }: { onPutBack: (item: StoredItem) => void }) {
  const items = useLiveQuery(listRemoved)
  return (
    <>
      <Lid title="找回拿掉的" />
      <div className="scroll">
        {items?.length === 0 && (
          <div className="empty">
            <strong>這裡是空的</strong>
            從清單拿掉的東西，會在這裡留 {KEEP_REMOVED_DAYS} 天
          </div>
        )}
        <ul>
          {items?.map((item) => (
            <li key={item.id} className="was">
              <Picture item={item} />
              <span className="words">
                <span className="name">{item.name || '看照片'}</span>
              </span>
              <button
                className="edit"
                aria-label={`把${item.name || '照片裡的東西'}放回清單`}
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
