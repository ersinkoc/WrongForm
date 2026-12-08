import { legalHoldSubjectId } from '@wrongform/sdk'
import type { LegalHold, LegalHoldStatus, LegalHoldSubject } from '@wrongform/sdk'
import { Button, Card, Dialog, Field, Input, Select, Skeleton, Textarea } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource, useWorkspacePermission } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

function FormSearch({ pick }: { readonly pick: (id: string) => void }) {
  const { t } = useMessages()
  const client = useApi()
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<string | null>(null)
  const [results] = useResource(useCallback(async signal => search === null
    ? undefined : client.forms(null, signal, { q: search, limit: 12 }), [client, search]))
  return <div className="grid gap-2 rounded-lg border border-(--wf-color-border) p-3">
    <Field label={t('legalHolds.findForm')}>{control => <div className="flex items-start gap-2">
      <Input {...control} value={query} onChange={event => setQuery(event.currentTarget.value)} maxLength={120}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); setSearch(query.trim()) } }} />
      <Button variant="secondary" onClick={() => setSearch(query.trim())}>{t('legalHolds.search')}</Button>
    </div>}</Field>
    {search !== null && results.kind === 'loading' && <Skeleton className="h-6" />}
    {results.kind === 'error' && <RequestError error={results.error} />}
    {results.kind === 'ready' && results.value && (results.value.items.length > 0
      ? <ul role="list" className="m-0 grid max-h-40 list-none gap-1 overflow-auto p-0">
        {results.value.items.map(form => <li key={form.id}>
          <Button variant="ghost" className="w-full justify-start" onClick={() => pick(form.id)}>{form.title}</Button>
        </li>)}
      </ul> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('legalHolds.noForms')}</p>)}
  </div>
}

function HoldForm({ saved }: { readonly saved: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const canReadForms = useWorkspacePermission('forms:read')
  const keyFor = useCreationKey()
  const action = useAction()
  const [subjectType, setType] = useState<LegalHoldSubject>('form')
  const [id, setId] = useState('')
  const [reason, setReason] = useState('')
  const subjectId = id.trim()
  const length = new TextEncoder().encode(reason.trim()).length
  const allowed = legalHoldSubjectId[subjectType].safeParse(subjectId).success && length > 0 && length <= 4_096
  function keepOpen(event: Event) { if (action.busy) event.preventDefault() }
  return <Dialog.Content className="grid gap-4" onEscapeKeyDown={keepOpen} onInteractOutside={keepOpen}>
    <div><Dialog.Title>{t('legalHolds.new')}</Dialog.Title><Dialog.Description>{t('legalHolds.createHelp')}</Dialog.Description></div>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault()
      if (!allowed) return
      void action.run(async () => {
        const input = { subjectType, subjectId, reason: reason.trim() }
        await client.createLegalHold(input, keyFor(input))
        saved()
      })
    }}>
      <Field label={t('legalHolds.type')}>
        {control => <Select triggerProps={control} disabled={action.busy} value={subjectType} onValueChange={value => {
          setType(value === 'submission' ? 'submission' : 'form')
          setId('')
        }} options={[{ value: 'form', label: t('legalHolds.form') }, { value: 'submission', label: t('legalHolds.submission') }]} />}
      </Field>
      {subjectType === 'form' && canReadForms && !action.busy && <FormSearch pick={setId} />}
      <Field label={t('legalHolds.subjectId')} description={t(subjectType === 'form' ? 'legalHolds.formIdHelp' : 'legalHolds.submissionIdHelp')} required>
        {control => <Input {...control} maxLength={36} autoComplete="off" spellCheck={false} value={id}
          disabled={action.busy} onChange={event => setId(event.currentTarget.value)} />}
      </Field>
      <Field label={t('legalHolds.reason')} description={length > 4_096 ? t('legalHolds.reasonTooLong') : undefined} required>
        {control => <Textarea {...control} autoComplete="off" value={reason} disabled={action.busy}
          onChange={event => setReason(event.currentTarget.value)} />}
      </Field>
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={!allowed || action.busy}>{t('legalHolds.create')}</Button>
      </div>
    </form>
  </Dialog.Content>
}

function HoldDetails({ id, released }: { readonly id: string; readonly released: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const [result, reload] = useResource(useCallback(signal => client.legalHold(id, signal), [client, id]))
  const [confirm, setConfirm] = useState(false)
  const action = useAction()
  const record = result.kind === 'ready' ? result.value : undefined
  function keepOpen(event: Event) { if (action.busy) event.preventDefault() }
  return <Dialog.Content className="grid gap-4" onEscapeKeyDown={keepOpen} onInteractOutside={keepOpen}>
    <div><Dialog.Title>{t('legalHolds.detail')}</Dialog.Title><Dialog.Description>{t('legalHolds.detailHelp')}</Dialog.Description></div>
    {result.kind === 'loading' && <div role="status" aria-label={t('app.loading')}><Skeleton className="h-16" /></div>}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {record && <div className="grid gap-1">
      <span className="font-semibold">{t('legalHolds.reason')}</span>
      <p className="m-0 max-h-52 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-lg bg-(--wf-color-background) p-3 text-sm">{record.value.reason}</p>
    </div>}
    {confirm && <p className="m-0 text-sm" role="status">{t('legalHolds.releaseHelp')}</p>}
    <RequestError error={action.error} />
    <div className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button variant="secondary" disabled={action.busy}>{t('legalHolds.close')}</Button></Dialog.Close>
      {record?.value.releasedAt === null && (confirm
        ? <Button disabled={action.busy} onClick={() => void action.run(async () => {
          try { await client.releaseLegalHold(id, record.etag) }
          catch (error) { setConfirm(false); reload(); throw error }
          released()
        })}>{t('legalHolds.confirmRelease')}</Button>
        : <Button onClick={() => setConfirm(true)}>{t('legalHolds.release')}</Button>)}
    </div>
  </Dialog.Content>
}

function HoldDetailDialog({ hold, released }: { readonly hold: LegalHold; readonly released: () => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('legalHolds.view')}</Button></Dialog.Trigger>
    {open && <HoldDetails id={hold.id} released={released} />}
  </Dialog.Root>
}

function HoldList({ status, cursor, hasPrevious, next, previous, onReleased }: {
  readonly status: LegalHoldStatus
  readonly cursor: string | null
  readonly hasPrevious: boolean
  readonly next: (cursor: string) => void
  readonly previous: () => void
  readonly onReleased: () => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [result, reload] = useResource(useCallback(signal => client.legalHolds(status, cursor, signal), [client, cursor, status]))
  if (result.kind === 'loading') return <div className="grid gap-2 p-4" role="status" aria-label={t('app.loading')}>
    <Skeleton className="h-5 w-32" /><Skeleton className="h-5 w-full" />
  </div>
  if (result.kind === 'error') return <div className="grid justify-items-start gap-2 p-4">
    <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    {hasPrevious && <Button variant="ghost" onClick={previous}>{t('privacy.previous')}</Button>}
  </div>
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const { items, nextCursor } = result.value
  return <>
    {items.length > 0 ? <ul role="list" className="m-0 list-none divide-y divide-(--wf-color-border) p-0">
      {items.map(hold => <li key={hold.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-sm font-semibold">{t(hold.subjectType === 'form' ? 'legalHolds.form' : 'legalHolds.submission')}</span>
            <time className="text-xs text-(--wf-color-muted)" dateTime={hold.releasedAt ?? hold.createdAt}>{format.format(new Date(hold.releasedAt ?? hold.createdAt))}</time>
          </div>
          <code className="break-all text-xs text-(--wf-color-muted)">{hold.subjectId}</code>
        </div>
        <HoldDetailDialog hold={hold} released={onReleased} />
      </li>)}
    </ul> : <p className="m-0 p-4 text-sm text-(--wf-color-muted)">{t(status === 'active' ? 'legalHolds.noActive' : 'legalHolds.noReleased')}</p>}
    {(hasPrevious || nextCursor) && <div className="flex flex-wrap justify-between gap-2 border-t border-(--wf-color-border) px-4 py-3">
      <Button variant="secondary" disabled={!hasPrevious} onClick={previous}>{t('privacy.previous')}</Button>
      <Button variant="secondary" disabled={!nextCursor} onClick={() => { if (nextCursor) next(nextCursor) }}>{t('privacy.next')}</Button>
    </div>}
  </>
}

export function LegalHolds() {
  const { t } = useMessages()
  const [status, setStatus] = useState<LegalHoldStatus>('active')
  const [trail, setTrail] = useState<readonly string[]>([])
  const [revision, refresh] = useState(0)
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState<'created' | 'released' | null>(null)
  const cursor = trail.at(-1) ?? null
  function updated(result: 'created' | 'released') {
    setOpen(false)
    setTrail([])
    setStatus('active')
    setNotice(result)
    refresh(value => value + 1)
  }
  return <Card className="min-w-0 overflow-hidden p-0!" aria-labelledby="legal-holds">
    <div className="grid gap-3 border-b border-(--wf-color-border) p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 id="legal-holds" className="m-0 text-base font-semibold">{t('legalHolds.title')}</h2>
          <p className="m-0 max-w-prose text-sm text-(--wf-color-muted)">{t('legalHolds.description')}</p>
        </div>
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger asChild><Button variant="secondary">{t('legalHolds.new')}</Button></Dialog.Trigger>
          {open && <HoldForm saved={() => updated('created')} />}
        </Dialog.Root>
      </div>
      <div className="flex flex-wrap gap-2">
        {(['active', 'released'] as const).map(value => <Button key={value} variant={status === value ? 'secondary' : 'ghost'}
          aria-pressed={status === value} onClick={() => { setStatus(value); setTrail([]); setNotice(null) }}>{t(value === 'active' ? 'legalHolds.active' : 'legalHolds.released')}</Button>)}
      </div>
    </div>
    {notice && <p className="m-0 px-4 pt-3 text-sm" role="status">{t(notice === 'created' ? 'legalHolds.created' : 'legalHolds.releasedNotice')}</p>}
    <HoldList key={`${status}:${revision}:${cursor ?? ''}`} status={status} cursor={cursor} hasPrevious={trail.length > 0}
      next={value => setTrail(items => [...items, value])} previous={() => setTrail(items => items.slice(0, -1))} onReleased={() => updated('released')} />
  </Card>
}
