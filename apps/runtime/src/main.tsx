import { setStyleNonce } from '@wrongform/ui'
import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import '@wrongform/renderer/styles.css'
import './tailwind.css'
import { observeEmbeddedDocument } from './embed-events.js'
import { beginResponseEdit, readResponseEditToken, ResponseEditShell } from './response-edit.js'
import { beginForm, OpeningForm, readResumeToken, ResumeForm, SessionShell } from './session-shell.js'

const root = document.getElementById('wf-root')
if (root) {
  const nonce = document.querySelector<HTMLScriptElement>('script[type="importmap"]')?.nonce
  if (nonce) setStyleNonce(nonce)
  const location = new URL(window.location.href)
  const editToken = readResponseEditToken(location.pathname)
  const resumeToken = readResumeToken(location.pathname)
  const content = editToken ? <ResponseEditShell token={editToken} started={beginResponseEdit(editToken)} />
    : resumeToken ? <ResumeForm token={resumeToken} /> :
    <Suspense fallback={<OpeningForm />}><SessionShell started={beginForm(location)} /></Suspense>
  observeEmbeddedDocument()
  createRoot(root).render(<StrictMode>{content}</StrictMode>)
}
