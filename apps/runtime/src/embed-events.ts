import type { EmbedMessage } from '@wrongform/embed'
import type { RespondentSubmissionReceipt } from '@wrongform/sdk'
import { useEffect, useLayoutEffect } from 'react'
import type { PublishedForm } from './published-form.js'

function parentOrigin() {
  if (window.parent === window) return
  const origin = document.querySelector<HTMLMetaElement>('meta[name="wrongform-embed-parent"]')?.content
  if (!origin) return
  const parsed = URL.parse(origin)
  if (parsed?.origin === origin && /^https?:$/u.test(parsed.protocol)) return origin
}

function post(origin: string, message: EmbedMessage) {
  window.parent.postMessage(message, origin)
}

export function observeEmbeddedDocument() {
  const origin = parentOrigin()
  if (!origin) return
  let lastHeight: number | undefined
  const update = () => {
    const height = Math.min(16_384, Math.max(1, Math.ceil(document.body.getBoundingClientRect().height)))
    if (height === lastHeight) return
    lastHeight = height
    post(origin, { type: 'wf:resize', height })
  }
  const observer = new ResizeObserver(update)
  observer.observe(document.body)
  update()
  const close = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) post(origin, { type: 'wf:close' })
  }
  window.addEventListener('keydown', close)
}

export function useEmbeddedFormEvents(engine: PublishedForm['engine'], receipt: RespondentSubmissionReceipt | undefined) {
  useEffect(() => {
    const origin = parentOrigin()
    if (!origin) return
    let previous: string | undefined
    const announce = () => {
      const current = engine.getNavigation().current
      if (!current || current === previous) return
      previous = current
      post(origin, { type: 'wf:page', pageId: current })
    }
    announce()
    return engine.subscribe(changes => { if (changes.pages?.length) announce() })
  }, [engine])

  useLayoutEffect(() => {
    const origin = parentOrigin()
    if (origin && receipt) post(origin, { type: 'wf:submitted', submissionId: receipt.submissionId, number: receipt.number })
  }, [receipt])
}
