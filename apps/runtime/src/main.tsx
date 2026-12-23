import { setStyleNonce } from '@wrongform/ui'
import { StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import '@wrongform/renderer/styles.css'
import './tailwind.css'
import { observeEmbeddedDocument } from './embed-events.js'
import { lazyLinkPage, LinkPage, ProofLink } from './link-page.js'
import { beginResponseEdit, ResponseCorrectionAccess, ResponseEditShell } from './response-edit.js'
import { beginForm, beginResumeForm, isResumeProof, OpeningForm, ResumeForm, SessionShell } from './session-shell.js'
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
  const approval = location.pathname === '/a/review'
  const tracking = location.pathname === '/s/status'
  const editorProof = document.querySelector<HTMLMetaElement>('meta[name="wrongform-editor-proof"]')
  const editToken = editorProof?.content
  editorProof?.remove()
  const resumeProof = document.querySelector<HTMLMetaElement>('meta[name="wrongform-resume-proof"]')
  const confirmedResume = resumeProof?.content
  resumeProof?.remove()
  const resumeRecovery = document.querySelector<HTMLMetaElement>('meta[name="wrongform-resume-recovery"]')
  const recoveryLocator = resumeRecovery?.content
  resumeRecovery?.remove()
  const content = verifyCode ? <LinkPage language={language}><VerificationPage code={verifyCode} language={language} /></LinkPage>
    : approval ? <ProofLink>{token => <LinkPage language={language}>
      <ActionPage token={token} preselected={location.searchParams.get('d')} language={language} />
    </LinkPage>}</ProofLink>
    : tracking ? <ProofLink>{token => <LinkPage language={language}>
      <TrackingPage token={token} language={language} />
    </LinkPage>}</ProofLink>
    : location.pathname === '/e/review' ? <ProofLink>{token => <ResponseCorrectionAccess token={token} />}</ProofLink>
    : editToken ? <ResponseEditShell token={editToken} started={beginResponseEdit(editToken)} />
    : confirmedResume ? <Suspense fallback={<OpeningForm />}><SessionShell started={beginResumeForm(confirmedResume)} /></Suspense>
    : recoveryLocator ? <ResumeForm token={recoveryLocator} mode="recover" />
    : location.pathname === '/r/review' ? <ProofLink>{token =>
      <ResumeForm token={isResumeProof(token) ? token : ''} mode="review" />
    }</ProofLink>
    : <Suspense fallback={<OpeningForm />}><SessionShell started={beginForm(location)} /></Suspense>
  if (!verifyCode && !tracking && !approval) observeEmbeddedDocument()
  createRoot(root).render(<StrictMode>{content}</StrictMode>)
}
