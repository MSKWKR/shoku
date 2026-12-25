import { MAX_QTY } from '../lib/items'
import type { StoredItem } from '../lib/types'
import { Lid } from './parts'
import { Picture } from './Picture'

interface Props {
  item: StoredItem
  onQty: (by: 1 | -1) => void
  onRename: () => void
  onRemove: () => void
}

export function EditView({ item, onQty, onRename, onRemove }: Props) {
  return (
    <>
      <Lid title="修改">
        <div className="card">
          <Picture name={item.name} />
          <span className="name">{item.name}</span>
        </div>
      </Lid>
      <div className="scroll pad">
        <h2>要買幾個？</h2>
        <div className="count">
          <button data-repeat aria-label="少一個" disabled={item.qty <= 1} onClick={() => onQty(-1)}>
            −
          </button>
          <output>{item.qty}</output>
          <button data-repeat aria-label="多一個" disabled={item.qty >= MAX_QTY} onClick={() => onQty(1)}>
            ＋
          </button>
        </div>
        <button className="big plain" onClick={onRename}>
          改名字
        </button>
        <button className="big red away" onClick={onRemove}>
          從清單拿掉
        </button>
      </div>
    </>
  )
}
