import { createRespondentClient } from '@wrongform/sdk/respondent'
import { Button } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { createDraftAutosave } from './draft-autosave.js'
import type { DraftStatus } from './draft-autosave.js'
import { captureDraft } from './draft-snapshot.js'
import type { PublishedForm } from './published-form.js'
import { ResumeLater } from './resume-later.js'

export interface DraftSession {
  readonly id: string
  readonly token: string
  readonly hasSavedDraft: boolean
}

export function DraftStatusBar({ form: { engine, schema, t }, session }: { readonly form: PublishedForm; readonly session: DraftSession }) {
  const { id, token, hasSavedDraft } = session
  const currentEngine = useRef(engine)
  const writer = useRef<ReturnType<typeof createDraftAutosave> | undefined>(undefined)
  const [status, setStatus] = useState<DraftStatus | null>(hasSavedDraft ? 'saved' : null)

  useEffect(() => {
    const client = createRespondentClient()
    const autosave = createDraftAutosave({
      read: () => captureDraft(currentEngine.current),
      online: () => navigator.onLine,
      send: (draft, keepalive) => client.saveDraft(id, token, draft, undefined, { keepalive }),
      status: setStatus,
    })
    writer.current = autosave
    const reconnect = () => { void autosave.flush() }
    const visibility = () => { void autosave.flush(document.visibilityState === 'hidden') }
    const hide = () => { void autosave.flush(true) }
    window.addEventListener('online', reconnect)
    window.addEventListener('offline', reconnect)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    return () => {
      autosave.dispose()
      writer.current = undefined
      window.removeEventListener('online', reconnect)
      window.removeEventListener('offline', reconnect)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
    }
  }, [id, token])

  useEffect(() => {
    const autosave = writer.current
    if (!autosave) return
    if (currentEngine.current !== engine) {
      currentEngine.current = engine
      autosave.markDirty(true)
    }
    let page = engine.getNavigation().current
    return engine.subscribe(changes => {
      const current = changes.pages?.length ? engine.getNavigation().current : page
      const moved = current !== page
      page = current
      if (moved || changes.values.length) autosave.markDirty(moved)
    })
  }, [engine, id, token])

  function saveBeforeSending(): Promise<boolean> {
    const autosave = writer.current
    if (!autosave) return Promise.resolve(false)
    autosave.markDirty()
    return autosave.flush()
  }

  return <div className="flex min-w-0 items-start gap-3">
    <div className="grid min-w-0 flex-1 justify-items-start gap-1">
      <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{status && t('draft.' + status)}</p>
      {status === 'failed' && <Button variant="ghost" onClick={() => { void writer.current?.flush() }}>{t('draft.retry')}</Button>}
    </div>
    {schema.settings.saveAndResume.emailLink && <ResumeLater session={session} t={t} save={saveBeforeSending} />}
  </div>
}
