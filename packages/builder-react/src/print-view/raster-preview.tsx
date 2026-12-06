import type { DraftPrintPreview, DraftPrintPreviewInput } from '@wrongform/builder-core/query'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, LocalImagePreview } from '@wrongform/ui'
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

export type LoadDraftPrintPreview = (params: DraftPrintPreviewInput, signal: AbortSignal) => Promise<DraftPrintPreview>

export interface DraftPrintConnection {
  readonly load: LoadDraftPrintPreview
  readonly rev: number
  readonly pending: boolean
  readonly scenarioScope?: string
}

type RenderState = { readonly kind: 'loading' | 'failed'; readonly key: string }
  | { readonly kind: 'ready'; readonly key: string; readonly pages: DraftPrintPreview['pages'] }

function fittedPaper(width: number, height: number) {
  return `min(100%, 42rem, calc((100dvh - var(--editor-toolbar-height, 4rem) - 8rem) * ${width / height}))`
}

export function printPaperStyle(width: number, height: number) {
  return { aspectRatio: width + ' / ' + height, width: fittedPaper(width, height) }
}

export function RasterPrintPreview({ connection: { load, rev, pending }, language, scenario, fallback, t }: {
  readonly connection: DraftPrintConnection
  readonly language: string
  readonly scenario?: { readonly name: string; readonly values: DraftPrintPreviewInput['sampleValues'] }
  readonly fallback: ReactNode
  readonly t: FormViewProps['t']
}) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<RenderState>()
  const [page, setPage] = useState(0)
  const key = JSON.stringify([rev, language, scenario?.name, attempt])
  useEffect(() => {
    if (pending) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setState({ kind: 'loading', key })
      void load({ rev, locale: language, ...(scenario?.values && { sampleValues: scenario.values }) }, controller.signal).then(result => {
        if (controller.signal.aborted) return
        setPage(0)
        setState(result.rev === rev ? { kind: 'ready', key, pages: result.pages } : { kind: 'failed', key })
      }, () => {
        if (!controller.signal.aborted) setState({ kind: 'failed', key })
      })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [key, language, load, pending, rev, scenario])

  const current = !pending && state?.key === key ? state : undefined
  const image = current?.kind === 'ready' ? current.pages[page] : undefined
  const blob = useMemo(() => image ? new Blob([Uint8Array.from(atob(image.png), character => character.charCodeAt(0))], { type: 'image/png' }) : undefined, [image])
  if (current?.kind !== 'ready' || !image || !blob) return <>
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm text-(--wf-color-muted)">
      {t(current?.kind === 'failed' ? 'builder.printPreviewUnavailable' : 'builder.printPreviewLoading')}
      {current?.kind === 'failed' && <Button variant="secondary" onClick={() => setAttempt(value => value + 1)}>{t('app.retry')}</Button>}
    </div>
    {fallback}
  </>
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="status" className="text-sm text-(--wf-color-muted)">
        {t('builder.printPageCount', { page: image.page, pages: current.pages.length })}
      </div>
      {current.pages.length > 1 && <div role="group" aria-label={t('builder.printPreviewPages')} className="flex gap-2">
        <Button variant="secondary" disabled={page === 0} onClick={() => setPage(value => value - 1)}>{t('builder.previewBack')}</Button>
        <Button variant="secondary" disabled={page === current.pages.length - 1} onClick={() => setPage(value => value + 1)}>{t('builder.printNextPage')}</Button>
      </div>}
    </div>
    <div className="mx-auto overflow-hidden rounded-sm border border-slate-300 bg-white shadow-sm" style={printPaperStyle(image.widthPt, image.heightPt)}>
      <LocalImagePreview blob={blob} label={t('builder.printPageImage', { page: image.page })}
        className="block h-auto w-full" />
    </div>
  </>
}
