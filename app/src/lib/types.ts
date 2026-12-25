/** Same names as the server's columns. Each `*_at` decides who wins for the values above it. */
export interface Item {
  id: string
  /** Empty: only a photo so far. */
  name: string
  name_at: string
  qty: number
  qty_at: string
  done: 0 | 1
  done_by: string
  done_at: string
  removed: 0 | 1
  removed_at: string
  photo: string | null
  added_by: string
  created_at: string
}

export interface StoredItem extends Item {
  /** 1 while the server does not have this version yet. */
  dirty: 0 | 1
  /** How often this phone may still ask what the photo shows. */
  naming?: number
}

export interface StoredPhoto {
  id: string
  /** Not a Blob: older iPhones lose those in IndexedDB. */
  jpeg: ArrayBuffer
  uploaded: 0 | 1
}
