import type { CSSProperties } from 'react'
import { KNOWN } from '../lib/catalog'
import { Bag, Tofu } from './icons'

interface Props {
  name: string
  drop?: boolean
  style?: CSSProperties
}

export function Picture({ name, drop, style }: Props) {
  const known = KNOWN.get(name)
  return (
    <span className={drop ? 'pic drop' : 'pic'} style={style} aria-hidden="true">
      {known === 'tofu' ? <Tofu /> : (known ?? <Bag />)}
    </span>
  )
}
