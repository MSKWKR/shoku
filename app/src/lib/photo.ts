import { ApiError, call } from './api'
import { cleanName } from './items'

const SIDE = 480
// The server gives up after 30 seconds.
const TIMEOUT = 35_000

export type Look =
  | { state: 'looking' | 'unsure' | 'offline' | 'unavailable' | 'broken' }
  | { state: 'named'; name: string }

/** The middle of the picture as a small square JPEG. Drawing it again also drops place and time. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    const side = Math.min(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    const [left, top] = [(width - side) / 2, (height - side) / 2]
    canvas.getContext('2d')!.drawImage(image, left, top, side, side, 0, 0, SIDE, SIDE)
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject()), 'image/jpeg', 0.75),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Asks the server what a photo shows. Neither side keeps the photo. */
export async function nameOf(code: string, jpeg: Blob): Promise<Look> {
  try {
    const answer = await call(
      code,
      '/api/v1/photo-name',
      { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg },
      async (response) => (await response.json()) as { status?: unknown; name?: unknown } | null,
      TIMEOUT,
    )
    const name = typeof answer?.name === 'string' ? cleanName(answer.name) : ''
    if (answer?.status === 'named' && name) return { state: 'named', name }
    return { state: answer?.status === 'unsure' ? 'unsure' : 'unavailable' }
  } catch (error) {
    const offline = error instanceof ApiError && error.kind === 'unreachable'
    return { state: offline ? 'offline' : 'unavailable' }
  }
}
