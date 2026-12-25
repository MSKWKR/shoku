import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { load } from './lib/store'
import './styles.css'

// The public test page: the same app, with a stand-in for the server.
if (import.meta.env.MODE === 'demo') (await import('./lib/demo')).startDemo()

// Without its storage the phone can still use the list; the server has everything.
await load().catch(() => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
