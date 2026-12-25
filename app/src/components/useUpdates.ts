import { useEffect, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

/**
 * Installs new versions by itself, so there is no button to explain: while nobody is looking, or
 * right after opening, before the first touch.
 */
export function useUpdates(): void {
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined)
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_url, found) => {
      registration.current = found
    },
  })

  const [touched, setTouched] = useState(false)
  useEffect(() => {
    const touch = () => setTouched(true)
    window.addEventListener('pointerdown', touch)
    return () => window.removeEventListener('pointerdown', touch)
  }, [])
  useEffect(() => {
    if (needRefresh && !touched) void updateServiceWorker(true)
  }, [needRefresh, touched, updateServiceWorker])

  useEffect(() => {
    const change = () => {
      if (document.visibilityState === 'visible') {
        setTouched(false)
        void registration.current?.update().catch(() => undefined)
      } else if (needRefresh) {
        void updateServiceWorker(true)
      }
    }
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [needRefresh, updateServiceWorker])
}
