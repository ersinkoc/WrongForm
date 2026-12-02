import { setStyleNonce } from '@wrongform/ui'
import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import '@wrongform/renderer/styles.css'
import './tailwind.css'
import { beginForm, OpeningForm, SessionShell } from './session-shell.js'

const root = document.getElementById('wf-root')
if (root) {
  const nonce = document.querySelector<HTMLScriptElement>('script[type="importmap"]')?.nonce
  if (nonce) setStyleNonce(nonce)
  const started = beginForm(new URL(window.location.href))
  createRoot(root).render(<StrictMode><Suspense fallback={<OpeningForm />}><SessionShell started={started} /></Suspense></StrictMode>)
}
