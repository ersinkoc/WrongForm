import { setStyleNonce } from '@wrongform/ui'
import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import '@wrongform/renderer/styles.css'
import './tailwind.css'
import { observeEmbeddedDocument } from './embed-events.js'
import { lazyLinkPage, LinkPage, ProofLink } from './link-page.js'
import { beginResponseEdit, readResponseEditToken, ResponseCorrectionAccess, ResponseEditShell } from './response-edit.js'
import { beginForm, beginResumeForm, OpeningForm, readResumeToken, ResumeForm, SessionShell } from './session-shell.js'
import { readVerificationCode } from './verify/api.js'

const ActionPage = lazyLinkPage(async () => (await import('./actions/action-page.js')).ActionPage)
const TrackingPage = lazyLinkPage(async () => (await import('./tracking/tracking-page.js')).TrackingPage)
const VerificationPage = lazyLinkPage(async () => (await import('./verify/verification-page.js')).VerificationPage)

const root = document.getElementById('wf-root')
if (root) {
  const nonce = document.querySelector<HTMLScriptElement>('script[type="importmap"]')?.nonce
  if (nonce) setStyleNonce(nonce)
  const location = new URL(window.location.href)
  const language = document.documentElement.lang === 'tr' ? 'tr' : 'en'
  const verifyCode = readVerificationCode(location.pathname)
  const actionToken = location.pathname === '/a/review' ? null : /^\/a\/([^/]+)\/?$/u.exec(location.pathname)?.[1]
  const trackingToken = location.pathname === '/s/status' ? null : /^\/s\/([^/]+)\/?$/u.exec(location.pathname)?.[1]
  const editorProof = document.querySelector<HTMLMetaElement>('meta[name="wrongform-editor-proof"]')
  const editToken = editorProof?.content ?? (location.pathname === '/e/review' ? null : readResponseEditToken(location.pathname))
  editorProof?.remove()
  const correctionAccess = document.querySelector<HTMLMetaElement>('meta[name="wrongform-correction-access"]')?.content
  const resumeReview = location.pathname === '/r/review'
  const resumeToken = readResumeToken(location.pathname)
  const resumeProof = document.querySelector<HTMLMetaElement>('meta[name="wrongform-resume-proof"]')
  const confirmedResume = resumeProof?.content
  resumeProof?.remove()
  const resumeRecovery = document.querySelector<HTMLMetaElement>('meta[name="wrongform-resume-recovery"]')
  const recoveryLocator = resumeRecovery?.content === 'true' ? resumeToken : resumeRecovery?.content
  resumeRecovery?.remove()
  const content = verifyCode ? <LinkPage language={language}><VerificationPage code={verifyCode} language={language} /></LinkPage>
    : actionToken !== undefined ? <ProofLink pathToken={actionToken}>{token => <LinkPage language={language}>
      <ActionPage token={token} preselected={location.searchParams.get('d')} language={language} />
    </LinkPage>}</ProofLink>
    : trackingToken !== undefined ? <ProofLink pathToken={trackingToken}>{token => <LinkPage language={language}>
      <TrackingPage token={token} language={language} />
    </LinkPage>}</ProofLink>
    : editToken !== undefined && correctionAccess ? <ProofLink pathToken={editToken}>{token =>
      <ResponseCorrectionAccess token={token} mode={correctionAccess} />
    }</ProofLink>
    : editToken ? <ResponseEditShell token={editToken} started={beginResponseEdit(editToken)} />
    : confirmedResume ? <Suspense fallback={<OpeningForm />}><SessionShell started={beginResumeForm(confirmedResume)} /></Suspense>
    : recoveryLocator ? <ResumeForm token={recoveryLocator} mode="recover" />
    : resumeReview ? <ProofLink pathToken={null}>{token =>
      <ResumeForm token={token.includes('.') ? readResumeToken('/r/' + token) ?? '' : ''} mode="review" />
    }</ProofLink>
    : resumeToken ? <ResumeForm token={resumeToken} mode="legacy" />
    : <Suspense fallback={<OpeningForm />}><SessionShell started={beginForm(location)} /></Suspense>
  if (!verifyCode && trackingToken === undefined && actionToken === undefined) observeEmbeddedDocument()
  createRoot(root).render(<StrictMode>{content}</StrictMode>)
}
