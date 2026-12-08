import '@fontsource-variable/inter'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'
import { startSync } from './sync/sync'
import { replaceHashLinks } from './hooks/useHashRoute'

startSync()
replaceHashLinks()

// Reload onto a new deploy as soon as its service worker takes over, and check
// for one hourly so an installed app left open doesn't stay on an old version.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (registration) setInterval(() => registration.update(), 60 * 60 * 1000)
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
