import { Button, Checkbox, Field, Input, Skeleton } from '@wrongform/ui'
import { CloseIcon } from '@wrongform/ui/icons'
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useState } from 'react'
import { RequestError, useResource } from './api.js'
import { useMessages } from './i18n.js'
import type { Message } from './i18n.js'

type Recipient = { readonly id: string; readonly name: string }
type LoadRecipients = (search: string, cursor: string | null, signal: AbortSignal) =>
  Promise<{ readonly items: readonly Recipient[]; readonly nextCursor: string | null }>

export function ScheduleRecipients({ loadPage, selected, onChange, disabled, limit = 20,
  labelKey = 'exportSchedule.recipients', searchKey = 'exportSchedule.search', roleKeys = false }: {
  readonly loadPage: LoadRecipients
  readonly selected: readonly string[]
  readonly onChange: (selected: readonly string[]) => void
  readonly disabled: boolean
  readonly limit?: number
  readonly labelKey?: Message
  readonly searchKey?: Message
  readonly roleKeys?: boolean
}) {
  const { t } = useMessages()
  const [input, setInput] = useState('')
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const search = useDeferredValue(input.trim())
  const label = useId()
  const remember = useCallback((items: ReadonlyMap<string, string>) => setNames(previous => new Map([...previous, ...items])), [])
  return <section aria-labelledby={label} className="grid min-w-0 gap-2.5 rounded-2xl bg-(--wf-color-background) p-3.5">
    <h4 id={label} className="m-0 text-sm font-semibold">{t(labelKey)}</h4>
    {selected.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">{selected.map(id => {
      const name = names.get(id) ?? (roleKeys ? id : t('exportSchedule.memberRef', { ref: id.slice(-6) }))
      return <li key={id} className="max-w-full"><button type="button" className="flex max-w-full items-center gap-1.5 rounded-full border border-(--wf-color-border) bg-(--wf-color-surface) px-2.5 py-1 text-xs focus-visible:outline-2"
        aria-label={t('exportSchedule.remove', { name })} disabled={disabled} onClick={() => onChange(selected.filter(value => value !== id))}>
        <span className="truncate">{name}</span><CloseIcon width={12} height={12} aria-hidden="true" />
      </button></li>
    })}</ul>}
    <Field label={t(searchKey)}>{control => <Input {...control} type="search" value={input} disabled={disabled}
      maxLength={120} autoComplete="off" onChange={event => setInput(event.currentTarget.value)} />}</Field>
    <RecipientOptions key={search} loadPage={loadPage} search={search} limit={limit} labelKey={labelKey} selected={selected} disabled={disabled} onChange={onChange}
      onRead={remember} />
    {selected.length === limit && <p className="m-0 text-xs text-(--wf-color-muted)">{t('exportSchedule.limit')}</p>}
  </section>
}

function RecipientOptions({ loadPage, search, selected, disabled, onChange, onRead, limit, labelKey }: {
  readonly loadPage: LoadRecipients; readonly search: string; readonly limit: number; readonly labelKey: Message;
  readonly selected: readonly string[]; readonly disabled: boolean; readonly onChange: (selected: readonly string[]) => void;
  readonly onRead: (items: ReadonlyMap<string, string>) => void }) {
  const { t } = useMessages()
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const cursor = cursors.at(-1) ?? null
  const load = useCallback((signal: AbortSignal) => loadPage(search, cursor, signal), [loadPage, search, cursor])
  const [result, reload] = useResource(load)
  const page = result.kind === 'ready' ? result.value : undefined
  const labels = useMemo(() => recipientLabels(page?.items ?? []), [page])
  useEffect(() => { if (labels.size) onRead(labels) }, [labels, onRead])
  if (result.kind === 'loading') return <div role="status" aria-label={t('app.loading')}><Skeleton className="h-10 rounded-lg" /></div>
  if (result.kind === 'error') return <div className="grid justify-items-start gap-2">
    <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  if (!page?.items.length) return <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('exportSchedule.noRecipients')}</p>
  return <>
    <ul className="m-0 grid max-h-36 list-none gap-0.5 overflow-auto p-0">{page.items.map(member => {
      const checked = selected.includes(member.id)
      const name = labels.get(member.id) ?? member.name
      return <li key={member.id}><label className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-sm hover:bg-(--wf-color-surface)">
        <Checkbox checked={checked} disabled={disabled || (!checked && selected.length >= limit)}
          onCheckedChange={value => onChange(value === true ? [...selected, member.id] : selected.filter(id => id !== member.id))} />
        <span className="wrap-anywhere">{name}</span>
      </label></li>
    })}</ul>
    {(cursors.length > 1 || page.nextCursor) && <nav className="flex justify-end gap-2" aria-label={t(labelKey)}>
      {cursors.length > 1 && <Button variant="secondary" disabled={disabled} onClick={() => { setCursors(previous => previous.slice(0, -1)); reload() }}>{t('inbox.previous')}</Button>}
      {page.nextCursor && <Button variant="secondary" disabled={disabled} onClick={() => { setCursors(previous => [...previous, page.nextCursor]); reload() }}>{t('inbox.next')}</Button>}
    </nav>}
  </>
}

function recipientLabels(items: readonly Recipient[]) {
  const counts = new Map<string, number>()
  for (const member of items) counts.set(member.name, (counts.get(member.name) ?? 0) + 1)
  return new Map(items.map(member => [member.id, (counts.get(member.name) ?? 0) > 1 ? `${member.name} · ${member.id.slice(-6)}` : member.name]))
}
