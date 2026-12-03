import type { Cond, CreateExportSchedule, ExportFormat, ExportSchedule, QueryField, Revision, SubmissionAssignee } from '@wrongform/sdk'
import { WrongformApiError } from '@wrongform/sdk'
import { Badge, Button, Checkbox, Field, Input, Select, Skeleton } from '@wrongform/ui'
import { AddIcon, CalendarIcon, CloseIcon } from '@wrongform/ui/icons'
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'

type Formats = readonly ExportFormat[]
type Frequency = 'daily' | 'weekly' | 'custom'
const weekdays = ['1', '2', '3', '4', '5', '6', '0'] as const
const formatsMessage = { csv: 'export.csv', json: 'export.json', xlsx: 'export.xlsx', zip: 'export.zip' } as const
const formatTitle = { csv: 'CSV', json: 'JSON', xlsx: 'XLSX', zip: 'ZIP' } as const

interface ScheduleContext {
  readonly formId: string
  readonly formats: Formats
  readonly filter?: Cond
  readonly columns: readonly QueryField[]
}

type Editor = { kind: 'new' } | { kind: 'edit'; record: Revision<ExportSchedule> }

function readTiming(cron?: string): { frequency: Frequency; time: string; weekday: string } {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/u.exec(cron ?? '')
  if (!match) return { frequency: cron ? 'custom' : 'daily', time: '09:00', weekday: '1' }
  const [, minutes = '0', hours = '9', day = '*'] = match
  return { frequency: day === '*' ? 'daily' : 'weekly', time: `${hours.padStart(2, '0')}:${minutes.padStart(2, '0')}`, weekday: day === '*' ? '1' : day }
}

function writeTiming(frequency: Frequency, time: string, weekday: string, custom: string) {
  if (frequency === 'custom') return custom.trim()
  const [hours, minutes] = time.split(':').map(Number)
  return hours === undefined || minutes === undefined ? '' : `${minutes} ${hours} * * ${frequency === 'weekly' ? weekday : '*'}`
}

export function ScheduledExports(context: ScheduleContext) {
  const { formId, formats } = context
  const { t } = useMessages()
  const [editor, setEditor] = useState<Editor>()
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const cursor = cursors.at(-1) ?? null
  const client = useApi()
  const action = useAction()
  const load = useCallback((signal: AbortSignal) => client.exportSchedules(formId, cursor, signal), [client, formId, cursor])
  const [result, reload] = useResource(load)
  const schedules = result.kind === 'ready' ? result.value : undefined
  const [status, setStatus] = useState<Message>()

  function edit(id: string) {
    void action.run(async () => { setEditor({ kind: 'edit', record: await client.exportSchedule(formId, id) }) })
  }
  function toggle({ id, enabled }: ExportSchedule) {
    void action.run(async () => {
      const current = await client.exportSchedule(formId, id)
      await client.updateExportSchedule(formId, id, { enabled: !enabled }, current.etag)
      reload()
      setStatus(enabled ? 'exportSchedule.pausedNotice' : 'exportSchedule.resumedNotice')
    })
  }
  function saved() {
    setEditor(undefined)
    setCursors([null])
    reload()
    setStatus('exportSchedule.saved')
  }
  if (editor) return <ScheduleEditor key={editor.kind === 'edit' ? editor.record.etag : 'new'} {...context} editor={editor}
    onCancel={() => setEditor(undefined)} onSaved={saved} onRefresh={setEditor} />

  return <section className="grid min-w-0 gap-4">
    <div className="flex justify-end">
      <Button disabled={!formats.length || action.busy} onClick={() => setEditor({ kind: 'new' })}>
        <AddIcon width={16} height={16} />{t('exportSchedule.new')}
      </Button>
    </div>
    {!formats.length && <p className="m-0 rounded-xl bg-(--wf-color-background) p-3 text-sm text-(--wf-color-muted)">{t('export.unavailable')}</p>}
    {status && <p className="m-0 text-sm font-medium" role="status">{t(status)}</p>}
    <RequestError error={action.error} />
    {result.kind === 'loading' && <div role="status" aria-label={t('app.loading')}><Skeleton className="h-24 rounded-2xl" /></div>}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {schedules && !schedules.items.length && <div className="flex items-center gap-3 rounded-2xl border border-dashed border-(--wf-color-border) px-4 py-5">
      <CalendarIcon width={20} height={20} aria-hidden="true" />
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('exportSchedule.empty')}</p>
    </div>}
    {schedules && schedules.items.length > 0 && <ul className="m-0 grid list-none gap-2 p-0">
      {schedules.items.map(item => <ScheduleCard key={item.id} item={item} busy={action.busy}
        onEdit={() => edit(item.id)} onToggle={() => toggle(item)} />)}
    </ul>}
    {schedules && (cursors.length > 1 || schedules.nextCursor) && <nav className="flex justify-end gap-2" aria-label={t('exportSchedule.list')}>
      {cursors.length > 1 && <Button variant="secondary" onClick={() => { setCursors(previous => previous.slice(0, -1)); reload() }}>{t('inbox.previous')}</Button>}
      {schedules.nextCursor && <Button variant="secondary" onClick={() => { setCursors(previous => [...previous, schedules.nextCursor]); reload() }}>{t('inbox.next')}</Button>}
    </nav>}
  </section>
}

function ScheduleCard({ item, busy, onEdit, onToggle }: { readonly item: ExportSchedule; readonly busy: boolean;
  readonly onEdit: () => void; readonly onToggle: () => void }) {
  const { t, locale } = useMessages()
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: item.timeZone })
  return <li className="grid min-w-0 gap-3 rounded-2xl border border-(--wf-color-border) px-4 py-3.5">
    <div className="flex min-w-0 items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="m-0 wrap-anywhere text-base font-semibold">{item.name}</h3>
        <p className="m-0 mt-0.5 text-xs text-(--wf-color-muted)">{formatTitle[item.format]} · {t('exportSchedule.recipientCount', { count: item.recipientIds.length })}</p>
      </div>
      <Badge tone={item.enabled ? 'success' : 'neutral'}>{t(item.enabled ? 'exportSchedule.active' : 'exportSchedule.paused')}</Badge>
    </div>
    {item.nextAt && <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
      <CalendarIcon width={14} height={14} aria-hidden="true" />
      <span className="text-(--wf-color-muted)">{t('exportSchedule.next')}</span>
      <time dateTime={item.nextAt} className="font-medium">{date.format(new Date(item.nextAt))}</time>
      <span className="wrap-anywhere text-xs text-(--wf-color-muted)">{item.timeZone}</span>
    </p>}
    {item.lastRunAt && <p className="m-0 text-xs text-(--wf-color-muted)">
      {t('exportSchedule.last', { time: date.format(new Date(item.lastRunAt)) })} · {t(item.lastFailureCode ? 'exportSchedule.skipped' : 'exportSchedule.delivered', { count: item.lastQueuedCount ?? 0 })}
    </p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" disabled={busy} onClick={onEdit}>{t('exportSchedule.edit')}</Button>
      <Button variant="secondary" disabled={busy} onClick={onToggle}>{t(item.enabled ? 'exportSchedule.pause' : 'exportSchedule.resume')}</Button>
    </div>
  </li>
}

function ScheduleEditor({ formId, formats, filter, columns, editor, onCancel, onSaved, onRefresh }: ScheduleContext & {
  readonly editor: Editor
  readonly onCancel: () => void
  readonly onSaved: () => void
  readonly onRefresh: (editor: Editor) => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const action = useAction()
  const makeKey = useCreationKey()
  const current = editor.kind === 'edit' ? editor.record.value : undefined
  const initial = readTiming(current?.cron)
  const [name, setName] = useState(current?.name ?? '')
  const [formatChoice, setFormat] = useState<ExportFormat>(current?.format ?? 'xlsx')
  const [frequency, setFrequency] = useState(initial.frequency)
  const [time, setTime] = useState(initial.time)
  const [weekday, setWeekday] = useState(initial.weekday)
  const [custom, setCustom] = useState(current?.cron ?? '')
  const [timeZone, setTimeZone] = useState(current?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC')
  const [recipients, setRecipients] = useState<readonly string[]>(current?.recipientIds ?? [])
  const [visibleColumns, setVisibleColumns] = useState(false)
  const calendar = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' })
  const availableFormats = current && !formats.includes(current.format) ? [current.format, ...formats] : formats
  const format = availableFormats.includes(formatChoice) ? formatChoice : availableFormats[0]
  const cron = writeTiming(frequency, time, weekday, custom)
  const scopeFilter = current ? current.query.filter : filter
  const canSave = name.trim() && format && recipients.length && cron && timeZone.trim() && !action.busy
  const stale = action.error instanceof WrongformApiError && action.error.code === 'conflict.stale'
  const zoneList = useId()
  const initialZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const zones = [...new Set([initialZone, 'UTC', 'Europe/Istanbul', 'Europe/London', 'America/New_York'].filter(Boolean))]

  function save() {
    if (!format || !canSave) return
    const query: CreateExportSchedule['query'] = current ? { ...current.query,
      ...(current.query.repeat === 'tables' && format !== 'xlsx' && format !== 'zip' && { repeat: 'rows' }),
      ...(current.query.includeFiles && format !== 'zip' && { includeFiles: false }),
    } : { ...(scopeFilter && { filter: scopeFilter }), ...(visibleColumns && columns.length && { columns: [...columns] }) }
    const settings = { name: name.trim(), cron, timeZone: timeZone.trim(), format, query, recipientIds: [...recipients] }
    void action.run(async () => {
      if (editor.kind === 'new') await client.createExportSchedule(formId, settings, makeKey(settings))
      else {
        const stored = editor.record.value
        const patch = {
          ...(settings.name !== stored.name && { name: settings.name }),
          ...(cron !== stored.cron && { cron }), ...(settings.timeZone !== stored.timeZone && { timeZone: settings.timeZone }),
          ...(format !== stored.format && { format, query }),
          ...(recipients.join() !== stored.recipientIds.join() && { recipientIds: settings.recipientIds }),
        }
        if (Object.keys(patch).length) await client.updateExportSchedule(formId, stored.id, patch, editor.record.etag)
      }
      onSaved()
    })
  }

  const issues = action.error instanceof WrongformApiError ? action.error.code : undefined
  const issueMessage: Message | undefined = issues === 'validation.export_schedule_cron' ? 'exportSchedule.invalidTime'
    : issues === 'validation.export_schedule_recipients' ? 'exportSchedule.invalidRecipients' : undefined
  return <form className="grid min-w-0 gap-4" aria-busy={action.busy} onSubmit={event => { event.preventDefault(); save() }}>
    <div>
      <h3 className="m-0 text-base font-semibold">{t(current ? 'exportSchedule.edit' : 'exportSchedule.new')}</h3>
      <p className="m-0 mt-1 text-sm text-(--wf-color-muted)">{t(scopeFilter ? (current ? 'exportSchedule.savedFilter' : 'export.filteredScope') : 'export.allScope')}</p>
    </div>
    <Field label={t('exportSchedule.name')}>{control => <Input {...control} required maxLength={120} value={name}
      onChange={event => setName(event.currentTarget.value)} disabled={action.busy} />}</Field>
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <Field label={t('export.format')}>{control => <Select triggerProps={control} disabled={action.busy} value={format ?? ''}
        options={availableFormats.map(value => ({ value, label: t(formatsMessage[value]) }))}
        onValueChange={value => { const selected = availableFormats.find(option => option === value); if (selected) setFormat(selected) }} />}</Field>
      <Field label={t('exportSchedule.frequency')}>{control => <Select triggerProps={control} disabled={action.busy} value={frequency}
        options={[{ value: 'daily', label: t('exportSchedule.daily') }, { value: 'weekly', label: t('exportSchedule.weekly') },
          { value: 'custom', label: t('exportSchedule.custom') }]}
        onValueChange={value => { if (value === 'daily' || value === 'weekly' || value === 'custom') setFrequency(value) }} />}</Field>
      {frequency === 'custom' ? <Field label={t('exportSchedule.cron')}>{control => <Input {...control} required value={custom} maxLength={120}
        placeholder="0 9 * * 1-5" disabled={action.busy} onChange={event => setCustom(event.currentTarget.value)} />}</Field>
        : <Field label={t('exportSchedule.time')}>{control => <Input {...control} type="time" required value={time} disabled={action.busy}
          onChange={event => setTime(event.currentTarget.value)} />}</Field>}
      {frequency === 'weekly' && <Field label={t('exportSchedule.weekday')}>{control => <Select triggerProps={control} disabled={action.busy}
        value={weekday} options={weekdays.map(value => ({ value, label: calendar.format(new Date(Date.UTC(2026, 0, 4 + Number(value)))) }))}
        onValueChange={setWeekday} />}</Field>}
      <Field label={t('exportSchedule.timeZone')}>{control => <Input {...control} list={zoneList} required maxLength={80} value={timeZone} disabled={action.busy}
        onChange={event => setTimeZone(event.currentTarget.value)} />}</Field>
      <datalist id={zoneList}>{zones.map(zone => <option key={zone} value={zone} />)}</datalist>
    </div>
    {!current && columns.length > 0 && <label className="flex cursor-pointer items-center gap-2.5 text-sm">
      <Checkbox checked={visibleColumns} disabled={action.busy} onCheckedChange={value => setVisibleColumns(value === true)} />
      {t('export.visibleColumns')}
    </label>}
    <ScheduleRecipients formId={formId} selected={recipients} onChange={setRecipients} disabled={action.busy} />
    {issueMessage ? <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t(issueMessage)}</p> : <RequestError error={action.error} />}
    <div className="sticky bottom-0 z-10 flex flex-wrap justify-end gap-2 border-t border-(--wf-color-border) bg-(--wf-color-surface) py-3">
      {stale && current && <Button variant="secondary" onClick={() => void action.run(async () => {
        onRefresh({ kind: 'edit', record: await client.exportSchedule(formId, current.id) })
      })}>{t('exportSchedule.reload')}</Button>}
      <Button variant="secondary" disabled={action.busy} onClick={onCancel}>{t('settings.cancel')}</Button>
      <Button type="submit" disabled={!canSave}>{t('exportSchedule.save')}</Button>
    </div>
  </form>
}

function ScheduleRecipients({ formId, selected, onChange, disabled }: { readonly formId: string; readonly selected: readonly string[];
  readonly onChange: (selected: readonly string[]) => void; readonly disabled: boolean }) {
  const { t } = useMessages()
  const [input, setInput] = useState('')
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map())
  const search = useDeferredValue(input.trim())
  const label = useId()
  const remember = useCallback((items: ReadonlyMap<string, string>) => setNames(previous => new Map([...previous, ...items])), [])
  return <section aria-labelledby={label} className="grid min-w-0 gap-2.5 rounded-2xl bg-(--wf-color-background) p-3.5">
    <h4 id={label} className="m-0 text-sm font-semibold">{t('exportSchedule.recipients')}</h4>
    {selected.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">{selected.map(id => {
      const name = names.get(id) ?? t('exportSchedule.memberRef', { ref: id.slice(-6) })
      return <li key={id} className="max-w-full"><button type="button" className="flex max-w-full items-center gap-1.5 rounded-full border border-(--wf-color-border) bg-(--wf-color-surface) px-2.5 py-1 text-xs focus-visible:outline-2"
        aria-label={t('exportSchedule.remove', { name })} disabled={disabled} onClick={() => onChange(selected.filter(value => value !== id))}>
        <span className="truncate">{name}</span><CloseIcon width={12} height={12} aria-hidden="true" />
      </button></li>
    })}</ul>}
    <Field label={t('exportSchedule.search')}>{control => <Input {...control} type="search" value={input} disabled={disabled}
      maxLength={120} autoComplete="off" onChange={event => setInput(event.currentTarget.value)} />}</Field>
    <RecipientOptions key={search} formId={formId} search={search} selected={selected} disabled={disabled} onChange={onChange}
      onRead={remember} />
    {selected.length === 20 && <p className="m-0 text-xs text-(--wf-color-muted)">{t('exportSchedule.limit')}</p>}
  </section>
}

function RecipientOptions({ formId, search, selected, disabled, onChange, onRead }: { readonly formId: string; readonly search: string;
  readonly selected: readonly string[]; readonly disabled: boolean; readonly onChange: (selected: readonly string[]) => void;
  readonly onRead: (items: ReadonlyMap<string, string>) => void }) {
  const { t } = useMessages()
  const client = useApi()
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const cursor = cursors.at(-1) ?? null
  const load = useCallback((signal: AbortSignal) => client.exportScheduleRecipients(formId, search, cursor, signal), [client, formId, search, cursor])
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
        <Checkbox checked={checked} disabled={disabled || (!checked && selected.length >= 20)}
          onCheckedChange={value => onChange(value === true ? [...selected, member.id] : selected.filter(id => id !== member.id))} />
        <span className="wrap-anywhere">{name}</span>
      </label></li>
    })}</ul>
    {(cursors.length > 1 || page.nextCursor) && <nav className="flex justify-end gap-2" aria-label={t('exportSchedule.recipients')}>
      {cursors.length > 1 && <Button variant="secondary" disabled={disabled} onClick={() => { setCursors(previous => previous.slice(0, -1)); reload() }}>{t('inbox.previous')}</Button>}
      {page.nextCursor && <Button variant="secondary" disabled={disabled} onClick={() => { setCursors(previous => [...previous, page.nextCursor]); reload() }}>{t('inbox.next')}</Button>}
    </nav>}
  </>
}

function recipientLabels(items: readonly SubmissionAssignee[]) {
  const counts = new Map<string, number>()
  for (const member of items) counts.set(member.name, (counts.get(member.name) ?? 0) + 1)
  return new Map(items.map(member => [member.id, (counts.get(member.name) ?? 0) > 1 ? `${member.name} · ${member.id.slice(-6)}` : member.name]))
}
