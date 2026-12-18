import type { FormViewProps } from '@wrongform/renderer'
import { createRespondentClient } from '@wrongform/sdk/respondent'
import type { RespondentReceiptDocument } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DraftSession } from './draft-runtime.js'

const pollIntervalMs = 1_500
const pollWindowMs = 60_000

type ReceiptState = RespondentReceiptDocument | { readonly status: 'unavailable' }

function saveReceipt(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  try { anchor.click() } finally {
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

export function ReceiptPdf({ submissionId, session: { id, token }, t }: {
  readonly submissionId: string
  readonly session: DraftSession
  readonly t: FormViewProps['t']
}) {
  const client = useMemo(() => createRespondentClient(), [])
  const [state, setState] = useState<ReceiptState>({ status: 'queued' })
  const [attempt, retry] = useState(0)
  const [downloading, setDownloading] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const downloadRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = Date.now() + pollWindowMs
    async function read() {
      try {
        const result = await client.receiptDocument(id, token, submissionId, signal)
        if (signal.aborted) return
        if (result.status !== 'queued') setState(result)
        else if (Date.now() < deadline) timer = setTimeout(() => { void read() }, pollIntervalMs)
        else setState({ status: 'unavailable' })
      } catch {
        if (!signal.aborted) setState({ status: 'unavailable' })
      }
    }
    setState({ status: 'queued' })
    setDownloading(false)
    setDownloadFailed(false)
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [attempt, client, id, submissionId, token])

  useEffect(() => () => {
    const request = downloadRequest.current
    downloadRequest.current = null
    request?.abort()
  }, [id, submissionId, token])

  async function download() {
    if (state.status !== 'ready' || downloadRequest.current) return
    const request = new AbortController()
    downloadRequest.current = request
    setDownloadFailed(false)
    setDownloading(true)
    try {
      const grant = Date.parse(state.expiresAt) > Date.now() + 1_000 ? state : await client.receiptDocument(id, token, submissionId, request.signal)
      if (grant.status !== 'ready') throw new Error('The receipt PDF link is unavailable')
      const blob = await client.downloadReceiptDocument(id, token, submissionId, grant.url, request.signal)
      if (!request.signal.aborted) {
        setState(grant)
        saveReceipt(blob, grant.filename)
      }
    } catch {
      if (!request.signal.aborted) setDownloadFailed(true)
    } finally {
      if (downloadRequest.current === request) downloadRequest.current = null
      if (!request.signal.aborted) setDownloading(false)
    }
  }

  if (state.status === 'ready') return <div className="flex flex-wrap items-center gap-2">
    {downloadFailed && <span role="alert" className="text-sm text-(--wf-color-danger)">{t('submit.pdfDownloadError')}</span>}
    <Button variant="secondary" disabled={downloading} onClick={() => { void download() }}>
      {t(downloading ? 'submit.pdfDownloading' : 'submit.pdf')}
    </Button>
  </div>
  return <div className="flex flex-wrap items-center gap-2">
    <span role="status" className="text-sm text-(--wf-color-muted)">{t(state.status === 'queued' ? 'submit.pdfPreparing'
      : state.status === 'failed' ? 'submit.pdfFailed' : 'submit.pdfStatusError')}</span>
    {state.status === 'unavailable' && <Button variant="secondary" onClick={() => retry(value => value + 1)}>{t('submit.pdfRetry')}</Button>}
  </div>
}
