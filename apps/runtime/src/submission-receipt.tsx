import type { FormViewProps } from '@wrongform/renderer'
import type { RespondentSubmissionReceipt } from '@wrongform/sdk'
import { CheckIcon } from '@wrongform/ui/icons'
import { useLayoutEffect, useRef } from 'react'
import type { DraftSession } from './draft-runtime.js'
import { ReceiptPdf } from './receipt-pdf.js'

const receiptLink = 'inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium underline underline-offset-4 text-(--wf-color-primary) focus-visible:outline-2 focus-visible:outline-offset-2'

function downloadAddress(input: string | undefined) {
  if (!input) return
  try {
    const url = new URL(input, document.baseURI)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href
  } catch { return }
}

export function SubmissionReceipt({ receipt, session, t }: {
  readonly receipt: RespondentSubmissionReceipt
  readonly session: DraftSession
  readonly t: FormViewProps['t']
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const { confirmation } = receipt
  const editProof = confirmation.kind === 'message' && confirmation.showEditLink ? receipt.editToken : undefined
  const receiptPdf = confirmation.kind === 'message' && confirmation.showPdfDownload && receipt.receiptPdf === true
  const pdfUrl = confirmation.kind === 'message' && confirmation.showPdfDownload ? downloadAddress(receipt.pdfUrl) : undefined
  useLayoutEffect(() => {
    heading.current?.focus()
    if (confirmation.kind === 'redirect') window.location.assign(confirmation.url)
  }, [confirmation])

  return <section aria-labelledby="wf-receipt-heading"
    className="overflow-hidden rounded-[var(--wf-tenant-radius,1rem)] border border-(--wf-color-border)/35 bg-(--wf-color-surface) shadow-sm">
    <div className="grid gap-5 bg-linear-to-br from-(--wf-color-success)/6 to-transparent p-5 sm:gap-6 sm:p-8">
      <span className="grid size-12 place-items-center rounded-2xl bg-(--wf-color-success)/12 text-(--wf-color-success)">
        <CheckIcon className="size-6" />
      </span>
      <div className="grid gap-2.5">
        <h2 id="wf-receipt-heading" ref={heading} tabIndex={-1}
          className="m-0 text-2xl leading-tight font-semibold tracking-tight wrap-anywhere outline-none sm:text-3xl">
          {confirmation.kind === 'message' ? confirmation.title || t('submit.received') : t('submit.received')}
        </h2>
        {confirmation.kind === 'message' && confirmation.body && <p className="m-0 max-w-prose leading-relaxed whitespace-pre-wrap wrap-anywhere text-(--wf-color-muted)">
          {confirmation.body}
        </p>}
        {confirmation.kind === 'message' && confirmation.results?.map((result, index) => <div key={index}
          className="grid gap-1 rounded-xl border border-(--wf-color-border)/60 bg-(--wf-color-surface) p-4 wrap-anywhere">
          {result.label && <h3 className="m-0 text-sm font-medium text-(--wf-color-muted)">{result.label}</h3>}
          <p className="m-0 text-xl font-semibold tabular-nums">{result.title ? `${result.value} · ${result.title}` : result.value}</p>
          {result.text && <p className="m-0 max-w-prose leading-relaxed whitespace-pre-wrap">{result.text}</p>}
        </div>)}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--wf-color-border)/25 px-5 py-3.5 sm:px-8">
      <p className="m-0 text-sm font-medium tabular-nums text-(--wf-color-muted)">{t('submit.number', { number: receipt.number })}</p>
      {confirmation.kind === 'redirect' && <a className={receiptLink} href={confirmation.url}>{t('wizard.next')}</a>}
      {confirmation.kind === 'message' && receipt.trackingToken && <a className={receiptLink}
        href={'/s/status#' + encodeURIComponent(receipt.trackingToken)} rel="noreferrer">{t('submit.track')}</a>}
      {editProof && <form method="post" action="/e/editor">
        <input type="hidden" name="proof" value={editProof} />
        <button type="submit" className={`${receiptLink} cursor-pointer`}>{t('edit.title')}</button>
      </form>}
      {receiptPdf ? <ReceiptPdf key={`${session.id}:${receipt.submissionId}`} submissionId={receipt.submissionId} session={session} t={t} />
        : pdfUrl && <a className={receiptLink} href={pdfUrl}>{t('submit.pdf')}</a>}
    </div>
  </section>
}
