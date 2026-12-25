import { useLiveQuery } from 'dexie-react-hooks'
import type { CSSProperties } from 'react'
import { KNOWN } from '../lib/catalog'
import { db } from '../lib/db'
import { Bag, Tofu } from './icons'

/** One address per photo for as long as the app is open; there are only a few small ones. */
const urls = new Map<string, string>()

function urlOf(id: string, jpeg: ArrayBuffer): string {
  let url = urls.get(id)
  if (!url) {
    url = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }))
    urls.set(id, url)
  }
  return url
}

interface Props {
  item: { name: string; photo?: string | null }
  drop?: boolean
  style?: CSSProperties
}

export function Picture({ item, drop, style }: Props) {
  const photo = useLiveQuery(
    async () => (item.photo ? await db.photos.get(item.photo) : undefined),
    [item.photo],
  )
  const classes = `pic${drop ? ' drop' : ''}`
  if (item.photo && photo) {
    return (
      <span className={`${classes} photo`} style={style}>
        <img src={urlOf(photo.id, photo.jpeg)} alt="" />
      </span>
    )
  }
  const known = KNOWN.get(item.name)
  return (
    <span className={classes} style={style} aria-hidden="true">
      {known === 'tofu' ? <Tofu /> : (known ?? <Bag />)}
    </span>
  )
}
