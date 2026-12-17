import { Badge, Button, Card, Skeleton } from '@wrongform/ui'
import { CheckIcon, FileIcon, ShieldIcon, WarningIcon } from '@wrongform/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { comparePdf, fetchVerification, VerificationError } from './api.js'
import type { VerificationRecord } from './api.js'
import { verificationMessages } from './messages.js'
import type { VerificationLanguage } from './messages.js'

type LoadState = { readonly kind: 'loading' | 'missing' | 'limited' | 'unavailable' } |
  { readonly kind: 'ready'; readonly record: VerificationRecord }
type ComparisonState = 'idle' | 'checking' | 'matches' | 'mismatch' | 'revokedMatch' | VerificationError['kind']

const muted = 'text-[var(--wf-color-muted)]'
const divider = 'border-solid border-0 border-t border-[var(--wf-color-border)]'

export function VerificationPage({ code, language }: { readonly code: string; readonly language: VerificationLanguage }) {
  const copy = verificationMessages[language]
  const dateTime = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' })
  const [comparison, setComparison] = useState<ComparisonState>('idle')
  const [retry, setRetry] = useState(0)
  const [unavailableLogo, setUnavailableLogo] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const logo = load.kind === 'ready' && load.record.logoUrl !== unavailableLogo ? load.record.logoUrl : undefined

  useEffect(() => {
    const controller = new AbortController()
    void fetchVerification(code, controller.signal).then(record => {
      if (!controller.signal.aborted) setLoad({ kind: 'ready', record })
    }, (error: unknown) => {
      if (controller.signal.aborted) return
      const kind = error instanceof VerificationError ? error.kind : 'unavailable'
      setLoad({ kind: kind === 'invalidFile' ? 'unavailable' : kind })
    })
    return () => controller.abort()
  }, [code, retry])

  async function check(file: File, record: VerificationRecord) {
    setComparison('checking')
    try {
      const result = await comparePdf(code, file)
      setLoad({ kind: 'ready', record: { ...record, status: result.status } })
      if (!result.matches) setComparison('mismatch')
      else setComparison(result.status === 'revoked' ? 'revokedMatch' : 'matches')
    } catch (error) {
      const kind = error instanceof VerificationError ? error.kind : 'unavailable'
      if (kind === 'missing') setLoad({ kind })
      setComparison(kind)
    }
  }

  return <main className="wf-verification mx-auto box-border min-h-dvh max-w-[42rem] px-4 py-10 sm:px-8 sm:py-18">
    <header className="mb-6 flex items-center gap-3">
      {logo ? <img src={logo} alt="" width={44} height={44}
        className="size-11 shrink-0 rounded-xl bg-[var(--wf-color-surface)] object-contain"
        onError={() => setUnavailableLogo(logo)} /> : <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[var(--wf-color-primary)] text-[var(--wf-color-primary-contrast)]">
        <ShieldIcon width={22} height={22} />
      </span>}
      <h1 className="m-0 text-xl font-semibold tracking-tight">{copy.title}</h1>
    </header>
    <Card className="wf-verification-card overflow-hidden">
      {load.kind === 'loading' && <div className="grid gap-3 p-6 sm:p-8" role="status">
        <Skeleton className="h-6 w-40" /><Skeleton className="h-8 w-3/4" /><span className="sr-only">{copy.lookingUp}</span>
      </div>}
      {load.kind !== 'loading' && load.kind !== 'ready' && <section className="p-6 sm:p-8" aria-live="polite">
        <h2 className="m-0 text-lg font-semibold">{copy[load.kind]}</h2>
        {(load.kind === 'unavailable' || load.kind === 'limited') && <Button className="mt-4" variant="secondary" onClick={() => {
          setLoad({ kind: 'loading' })
          setRetry(attempt => attempt + 1)
        }}>{copy.retry}</Button>}
      </section>}
      {load.kind === 'ready' && <>
        <section className="p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`m-0 text-sm font-medium ${muted}`}>{load.record.tenantName}</p>
            <Badge className="gap-1" tone={load.record.status === 'valid' ? 'success' : 'danger'}>
              {load.record.status === 'valid' ? <CheckIcon width={14} height={14} /> : <WarningIcon width={14} height={14} />}
              {copy[load.record.status]}
            </Badge>
          </div>
          <h2 className="mt-3 mb-5 text-2xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{load.record.formTitle}</h2>
          <dl className="m-0 grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <div><dt className={`text-sm ${muted}`}>{copy.response}</dt><dd className="m-0 font-medium">#{load.record.submissionNumber}</dd></div>
            <div><dt className={`text-sm ${muted}`}>{copy.created}</dt><dd className="m-0 font-medium"><time dateTime={load.record.createdAt}>
              {dateTime.format(new Date(load.record.createdAt))}
            </time></dd></div>
            {load.record.signatureRecordedAt && <div className="sm:col-span-2">
              <dt className={`text-sm ${muted}`}>{copy.signed}</dt>
              <dd className="m-0 font-medium"><time dateTime={load.record.signatureRecordedAt}>
                {dateTime.format(new Date(load.record.signatureRecordedAt))}
              </time></dd>
            </div>}
            <div className="sm:col-span-2"><dt className={`text-sm ${muted}`}>{copy.fingerprint}</dt>
              <dd className="m-0"><code className="mt-1 block rounded-lg bg-[var(--wf-color-background)] px-3 py-2 font-mono text-xs leading-relaxed break-all">{load.record.sha256}</code></dd>
            </div>
          </dl>
        </section>
        <section className={`p-6 sm:p-8 ${divider}`} aria-labelledby="compare-pdf-title">
          <h2 id="compare-pdf-title" className="m-0 text-lg font-semibold">{copy.compare}</h2>
          <p className={`mt-1 mb-4 text-sm ${muted}`}>{copy.privacy}</p>
          <input ref={input} hidden type="file" accept=".pdf,application/pdf" aria-label={copy.choose} onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void check(file, load.record)
          }} />
          <Button onClick={() => input.current?.click()} disabled={comparison === 'checking'}><FileIcon width={17} height={17} />{copy.choose}</Button>
          <div role="status" className="text-sm font-medium not-empty:mt-3">
            {comparison === 'matches' && <CheckIcon width={15} height={15} className="me-1 align-text-bottom text-[var(--wf-color-success)]" />}
            {(comparison === 'mismatch' || comparison === 'revokedMatch') && <WarningIcon width={15} height={15}
              className="me-1 align-text-bottom text-[var(--wf-color-danger)]" />}
            {comparison !== 'idle' && copy[comparison]}
          </div>
        </section>
      </>}
    </Card>
  </main>
}
