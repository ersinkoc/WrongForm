import { setStyleNonce } from '@wrongform/ui'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import '@wrongform/renderer/styles.css'
import './tailwind.css'
import { observeEmbeddedDocument } from './embed-events.js'
import { beginResponseEdit, readResponseEditToken, ResponseCorrectionAccess, ResponseEditShell } from './response-edit.js'
import { beginForm, beginResumeForm, OpeningForm, readResumeToken, ResumeForm, SessionShell } from './session-shell.js'
import { readVerificationCode } from './verify/api.js'

const ActionPage = lazy(async () => ({ default: (await import('./actions/action-page.js')).ActionPage }))
const TrackingPage = lazy(async () => ({ default: (await import('./tracking/tracking-page.js')).TrackingPage }))
const VerificationPage = lazy(async () => ({ default: (await import('./verify/verification-page.js')).VerificationPage }))


const root = document.getElementById('wf-root')
if (root) {
  const nonce = document.querySelector<HTMLScriptElement>('script[type="importmap"]')?.nonce
  if (nonce) setStyleNonce(nonce)
  const location = new URL(window.location.href)
  const verifyCode = readVerificationCode(location.pathname)
  const actionToken = location.pathname === '/a/review' ? location.hash.slice(1) : /^\/a\/([^/]+)\/?$/u.exec(location.pathname)?.[1]
  const trackingToken = location.pathname === '/s/status' ? location.hash.slice(1) : /^\/s\/([^/]+)\/?$/u.exec(location.pathname)?.[1]
  const editorProof = document.querySelector<HTMLMetaElement>('meta[name="wrongform-editor-proof"]')
  const editToken = editorProof?.content ?? (location.pathname === '/e/review' ? location.hash.slice(1) : readResponseEditToken(location.pathname))
  editorProof?.remove()
  const correctionAccess = document.querySelector<HTMLMetaElement>('meta[name="wrongform-correction-access"]')?.content
  const resumeReview = location.pathname === '/r/review'
  const resumeReviewProof = resumeReview ? readResumeToken('/r/' + location.hash.slice(1)) : undefined
  const resumeToken = readResumeToken(location.pathname)
  const resumeProof = document.querySelector<HTMLMetaElement>('meta[name="wrongform-resume-proof"]')
  const confirmedResume = resumeProof?.content
  resumeProof?.remove()
  const resumeRecovery = document.querySelector<HTMLMetaElement>('meta[name="wrongform-resume-recovery"]')
  const recoveryLocator = resumeRecovery?.content === 'true' ? resumeToken : resumeRecovery?.content
  resumeRecovery?.remove()
  const content = verifyCode ? <Suspense fallback={null}><VerificationPage code={verifyCode}
    language={document.documentElement.lang === 'tr' ? 'tr' : 'en'} /></Suspense>
    : actionToken !== undefined ? <Suspense fallback={null}><ActionPage token={actionToken} preselected={location.searchParams.get('d')}
      language={document.documentElement.lang === 'tr' ? 'tr' : 'en'} /></Suspense>
    : trackingToken !== undefined ? <Suspense fallback={null}><TrackingPage token={trackingToken}
      language={document.documentElement.lang === 'tr' ? 'tr' : 'en'} /></Suspense>
    : editToken !== undefined && correctionAccess ? <ResponseCorrectionAccess token={editToken} mode={correctionAccess} />
    : editToken ? <ResponseEditShell token={editToken} started={beginResponseEdit(editToken)} />
    : confirmedResume ? <Suspense fallback={<OpeningForm />}><SessionShell started={beginResumeForm(confirmedResume)} /></Suspense>
    : recoveryLocator ? <ResumeForm token={recoveryLocator} mode="recover" />
    : resumeReview ? <ResumeForm token={resumeReviewProof?.includes('.') ? resumeReviewProof : ''} mode="review" />
    : resumeToken ? <ResumeForm token={resumeToken} mode="legacy" />
    : <Suspense fallback={<OpeningForm />}><SessionShell started={beginForm(location)} /></Suspense>
  if (!verifyCode && trackingToken === undefined && actionToken === undefined) observeEmbeddedDocument()
  createRoot(root).render(<StrictMode>{content}</StrictMode>)
}
