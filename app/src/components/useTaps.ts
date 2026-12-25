import { useEffect, useRef } from 'react'

const TOO_SOON = 350
const SAME_SPOT = 40

/**
 * Shaky hands often tap twice. The second tap on the same spot does not count, also when the first
 * one has just brought another button there. Changing one's mind takes longer than this.
 * Buttons marked `data-repeat` are meant for quick tapping.
 */
export function useSingleTaps(): void {
  const last = useRef({ at: -Infinity, x: 0, y: 0 })
  useEffect(() => {
    const filter = (event: MouseEvent) => {
      // The keyboard, a screen reader or the app itself: no finger, no shaking.
      if (event.detail === 0) return
      if ((event.target as Element).closest?.('[data-repeat]')) return
      const { timeStamp: at, clientX: x, clientY: y } = event
      const near = Math.hypot(x - last.current.x, y - last.current.y) < SAME_SPOT
      if (near && at - last.current.at < TOO_SOON) {
        event.stopPropagation()
        event.preventDefault()
        return
      }
      last.current = { at, x, y }
    }
    window.addEventListener('click', filter, true)
    return () => window.removeEventListener('click', filter, true)
  }, [])
}
