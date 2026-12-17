import { WrongformApiError } from '@wrongform/sdk'
import type { DashboardReportSchedule, DashboardReportScheduleState, Revision } from '@wrongform/sdk'
import { Button, Checkbox, Dialog, Field, Input, Select, Tabs } from '@wrongform/ui'
import { CalendarIcon } from '@wrongform/ui/icons'
import { useCallback, useId, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { ScheduleRecipients } from '../../schedule-recipients.js'
import { readTiming, weekdays, writeTiming } from '../../schedule-timing.js'

export function DashboardReportScheduleControl({ dashboardId }: { readonly dashboardId: string }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary"><CalendarIcon width={16} height={16} />{t('dashboards.reportSchedule')}</Button></Dialog.Trigger>
    {open && <ReportScheduleDialog dashboardId={dashboardId} />}
  </Dialog.Root>
}

function ReportScheduleDialog({ dashboardId }: { readonly dashboardId: string }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.dashboardReportSchedule(dashboardId, signal), [client, dashboardId])
  const [result, reload] = useResource(load)
  const [updated, setUpdated] = useState<Revision<DashboardReportScheduleState>>()
  const [saved, setSaved] = useState(false)
  const record = updated ?? (result.kind === 'ready' ? result.value : undefined)
  const action = useAction()
  return <Dialog.Content className="grid gap-4" onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (action.busy) event.preventDefault() }}>
    <Dialog.Title>{t('dashboards.reportSchedule')}</Dialog.Title>
    <Dialog.Description>{t('dashboards.reportScheduleDescription')}</Dialog.Description>
    {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2"><RequestError error={result.error} />
      <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></div>}
    {record && <ReportScheduleEditor key={record.etag} dashboardId={dashboardId} record={record} busy={action.busy}
      error={action.error} saved={saved} onSave={settings => void action.run(async () => {
        setUpdated(await client.updateDashboardReportSchedule(dashboardId, settings, record.etag))
        setSaved(true)
      })}
      onReload={() => void action.run(async () => {
        setUpdated(await client.dashboardReportSchedule(dashboardId))
        setSaved(false)
      })} />}
  </Dialog.Content>
}

function ReportScheduleEditor({ dashboardId, record, saved, busy, error, onSave, onReload }: {
  readonly dashboardId: string
  readonly record: Revision<DashboardReportScheduleState>
  readonly saved: boolean
  readonly busy: boolean
  readonly error: unknown
  readonly onSave: (settings: DashboardReportSchedule) => void
  readonly onReload: () => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const { schedule, nextAt, available } = record.value
  const initial = readTiming(schedule?.cron)
  const [frequency, setFrequency] = useState(initial.frequency)
  const [time, setTime] = useState(initial.time)
  const [weekday, setWeekday] = useState(initial.weekday)
  const [custom, setCustom] = useState(schedule?.cron ?? '')
  const [timeZone, setTimeZone] = useState(schedule?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC')
  const [format, setFormat] = useState<DashboardReportSchedule['format']>(schedule?.format ?? 'pdf')
  const [enabled, setEnabled] = useState(schedule?.enabled ?? false)
  const [users, setUsers] = useState<readonly string[]>(schedule?.recipients.flatMap(item => item.kind === 'user' ? [item.userId] : []) ?? [])
  const [roles, setRoles] = useState<readonly string[]>(schedule?.recipients.flatMap(item => item.kind === 'role' ? [item.roleKey] : []) ?? [])
  const zoneList = useId()
  const initialZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const zones = [...new Set([initialZone, 'UTC', 'Europe/Istanbul', 'Europe/London', 'America/New_York'].filter(Boolean))]
  const calendar = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' })
  const next = nextAt && new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short',
    timeZone: schedule?.timeZone ?? 'UTC' }).format(new Date(nextAt))
  const loadUsers = useCallback((search: string, cursor: string | null, signal: AbortSignal) =>
    client.dashboardReportRecipients(dashboardId, 'user', search, cursor, signal), [client, dashboardId])
  const loadRoles = useCallback((search: string, cursor: string | null, signal: AbortSignal) =>
    client.dashboardReportRecipients(dashboardId, 'role', search, cursor, signal), [client, dashboardId])
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const cron = writeTiming(frequency, time, weekday, custom)
  const count = users.length + roles.length
  const valid = cron && timeZone.trim() && count > 0 && count <= 20 && !(enabled && !available)
  return <form className="grid min-w-0 gap-4" onSubmit={event => {
    event.preventDefault()
    if (!valid || busy || stale) return
    onSave({ cron, timeZone: timeZone.trim(), format, enabled, recipients: [
      ...users.map(userId => ({ kind: 'user' as const, userId })),
      ...roles.map(roleKey => ({ kind: 'role' as const, roleKey, mode: 'each' as const })),
    ] })
  }}>
    {!available && <p className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm text-(--wf-color-muted)">{t('dashboards.reportDeliveryUnavailable')}</p>}
    {nextAt && next && <p className="m-0 text-sm text-(--wf-color-muted)">{t('exportSchedule.next')}{' '}
      <time dateTime={nextAt} className="font-medium">{next} · {schedule?.timeZone}</time>
    </p>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <Field label={t('export.format')}>{control => <Select triggerProps={control} disabled={busy} value={format}
        options={[{ value: 'pdf', label: 'PDF' }, { value: 'link', label: t('dashboards.reportLink') }]}
        onValueChange={value => { if (value === 'pdf' || value === 'link') setFormat(value) }} />}</Field>
      <Field label={t('exportSchedule.frequency')}>{control => <Select triggerProps={control} disabled={busy} value={frequency}
        options={[{ value: 'daily', label: t('exportSchedule.daily') }, { value: 'weekly', label: t('exportSchedule.weekly') },
          { value: 'custom', label: t('exportSchedule.custom') }]}
        onValueChange={value => { if (value === 'daily' || value === 'weekly' || value === 'custom') setFrequency(value) }} />}</Field>
      {frequency === 'custom' ? <Field label={t('exportSchedule.cron')}>{control => <Input {...control} required maxLength={120}
        value={custom} placeholder="0 9 * * 1-5" disabled={busy} onChange={event => setCustom(event.currentTarget.value)} />}</Field>
        : <Field label={t('exportSchedule.time')}>{control => <Input {...control} required type="time" value={time} disabled={busy}
          onChange={event => setTime(event.currentTarget.value)} />}</Field>}
      {frequency === 'weekly' && <Field label={t('exportSchedule.weekday')}>{control => <Select triggerProps={control} disabled={busy}
        value={weekday} options={weekdays.map(value => ({ value, label: calendar.format(new Date(Date.UTC(2026, 0, 4 + Number(value)))) }))}
        onValueChange={setWeekday} />}</Field>}
      <Field label={t('exportSchedule.timeZone')}>{control => <Input {...control} list={zoneList} required maxLength={80}
        value={timeZone} disabled={busy} onChange={event => setTimeZone(event.currentTarget.value)} />}</Field>
      <datalist id={zoneList}>{zones.map(zone => <option key={zone} value={zone} />)}</datalist>
    </div>
    <Tabs.Root defaultValue="users">
      <Tabs.List aria-label={t('exportSchedule.recipients')}>
        <Tabs.Trigger value="users">{t('dashboards.reportMembers')} ({users.length})</Tabs.Trigger>
        <Tabs.Trigger value="roles">{t('dashboards.reportRoles')} ({roles.length})</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="users"><ScheduleRecipients loadPage={loadUsers} selected={users} onChange={setUsers} limit={20 - roles.length}
        disabled={busy} labelKey="dashboards.reportMembers" /></Tabs.Content>
      <Tabs.Content value="roles"><ScheduleRecipients loadPage={loadRoles} selected={roles} onChange={setRoles} limit={20 - users.length}
        disabled={busy} labelKey="dashboards.reportRoles" searchKey="dashboards.reportSearchRoles" roleKeys /></Tabs.Content>
    </Tabs.Root>
    <label className="flex items-center gap-2.5 text-sm">
      <Checkbox checked={enabled} disabled={busy || (!available && !enabled)} onCheckedChange={value => setEnabled(value === true)} />
      {t('dashboards.reportEnabled')}
    </label>
    {saved && <p className="m-0 text-sm font-medium" role="status">{t('dashboards.reportSaved')}</p>}
    <RequestError error={error} />
    <div className="flex flex-wrap justify-end gap-2">
      {stale && <Button type="button" variant="secondary" onClick={onReload} disabled={busy}>{t('exportSchedule.reload')}</Button>}
      <Dialog.Close asChild><Button type="button" variant="secondary" disabled={busy}>{t('settings.close')}</Button></Dialog.Close>
      <Button type="submit" disabled={!valid || busy || stale}>{t('settings.save')}</Button>
    </div>
  </form>
}
