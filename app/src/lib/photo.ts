const SIDE = 480

/** The middle of the picture as a small square JPEG. Drawing it again also drops place and time. */
export async function shrinkPhoto(file: Blob): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIDE
    canvas
      .getContext('2d')!
      .drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        SIDE,
        SIDE,
      )
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.75),
    )
    if (!blob) throw new Error('no picture')
    return await blob.arrayBuffer()
  } finally {
    URL.revokeObjectURL(url)
  }
}
