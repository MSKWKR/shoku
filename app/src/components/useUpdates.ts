import { useEffect, useRef } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'

/** Installs new versions by itself, while nobody is looking, so there is no button to explain. */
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

  useEffect(() => {
    const change = () => {
      if (document.visibilityState === 'visible') {
        void registration.current?.update().catch(() => undefined)
      } else if (needRefresh) {
        void updateServiceWorker(true)
      }
    }
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [needRefresh, updateServiceWorker])
}
