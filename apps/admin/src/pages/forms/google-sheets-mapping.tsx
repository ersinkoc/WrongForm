import { WrongformApiError } from '@wrongform/sdk'
import type { GoogleSheetsMapping, GoogleSheetsMappingUpdate, Revision } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useActiveTenantId, useApi, useResource, useTenantPermissions, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { Link } from '../../router.js'

const settingsPath = '/admin/settings/plugins'

function columnName(index: number) {
  let position = index + 2
  let label = ''
  while (position > 0) {
    position--
    label = String.fromCharCode(65 + position % 26) + label
    position = Math.floor(position / 26)
  }
  return label
}

function MappingFields({ formId, initial, reload, saved }: {
  readonly formId: string
  readonly initial: Revision<GoogleSheetsMapping>
  readonly reload: () => void
  readonly saved: (value: Revision<GoogleSheetsMapping>) => void
}) {
  const { t, locale } = useMessages()
  const { googleSheetsTabs, saveFormGoogleSheetsMapping } = useApi()
  const [tabs, retryTabs] = useResource(googleSheetsTabs)
  const { mapping, fields, spreadsheetId, active } = initial.value
  const [sheetId, chooseSheet] = useState(mapping?.spreadsheetId === spreadsheetId ? String(mapping?.sheetId ?? '') : '')
  const [ids, setIds] = useState(() => mapping?.fieldIds.filter(id => fields.some(field => field.id === id)) ?? [])
  const { busy, error, run } = useAction()
  const code = error instanceof WrongformApiError ? error.code : null
  const stale = code === 'conflict.stale' || code === 'conflict.google_sheets_connection_changed'
  const labels = new Map(fields.map(field => [field.id, field.label[locale] ?? field.label[locale.split('-')[0] ?? locale] ?? field.label.en ?? field.key]))
  const file = tabs.kind === 'ready' && tabs.value.spreadsheetId === spreadsheetId ? tabs.value : null
  const selectedTab = file?.tabs.find(tab => String(tab.sheetId) === sheetId)
  const remaining = fields.filter(field => !ids.includes(field.id))
  const fits = !!selectedTab && ids.length + 1 <= selectedTab.columnCount
  const save = (update: GoogleSheetsMappingUpdate) => run(async () => saved(await saveFormGoogleSheetsMapping(formId, update, initial.etag)))

  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (selectedTab && ids.length && fits && !busy && !stale) void save({ enabled: true, sheetId: selectedTab.sheetId, fieldIds: ids })
  }}>
    {mapping && <div><Badge tone={active ? 'success' : 'neutral'}>
      {t(active ? 'sheets.mappingActive' : mapping.enabled ? 'sheets.mappingReview' : 'sheets.mappingPaused')}
    </Badge></div>}
    {tabs.kind === 'loading' && <p className="m-0" role="status">{t('sheets.loadingTabs')}</p>}
    {tabs.kind === 'error' && <div className="flex flex-wrap gap-2"><RequestError error={tabs.error} />
      <Button variant="secondary" onClick={retryTabs}>{t('app.retry')}</Button></div>}
    {tabs.kind === 'ready' && !file && <Button variant="secondary" onClick={reload}>{t('settings.reload')}</Button>}
    {file && <Field label={t('sheets.mappingTab')} required>{control =>
      <Select triggerProps={control} value={selectedTab ? sheetId : ''} onValueChange={chooseSheet} disabled={busy || stale || !file.tabs.length}
        placeholder={t('sheets.chooseTab')} options={file.tabs.map(tab => ({ value: String(tab.sheetId), label: tab.title }))} />}</Field>}
    <div className="grid gap-2">
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('sheets.mappingColumns')}</p>
      <ol aria-label={t('sheets.mappingOrder')} className="m-0 grid max-h-64 list-none gap-2 overflow-auto p-0">
        {ids.map((id, index) => {
          const label = labels.get(id) ?? id
          const move = (offset: number) => setIds(current => {
            const next = index + offset
            if (next < 0 || next >= current.length) return current
            return current.map((fieldId, position) => position === index ? current[next] ?? fieldId : position === next ? id : fieldId)
          })
          return <li key={id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-(--wf-color-border) px-3 py-2">
            <span className="min-w-0 flex-1 wrap-anywhere"><strong>{columnName(index)}</strong> · {label}</span>
            <div className="flex flex-wrap gap-1">
              <Button variant="ghost" aria-label={t('sheets.fieldUp', { field: label })} disabled={busy || stale || index === 0} onClick={() => move(-1)}>↑</Button>
              <Button variant="ghost" aria-label={t('sheets.fieldDown', { field: label })} disabled={busy || stale || index === ids.length - 1} onClick={() => move(1)}>↓</Button>
              <Button variant="ghost" aria-label={t('sheets.fieldRemove', { field: label })} disabled={busy || stale}
                onClick={() => setIds(current => current.filter(value => value !== id))}>{t('sheets.removeField')}</Button>
            </div>
          </li>
        })}
      </ol>
      <Field label={t('sheets.mappingField')}>{control => <Select triggerProps={control} value="" disabled={busy || stale || !remaining.length}
        placeholder={t('sheets.chooseField')} options={remaining.map(field => ({ value: field.id, label: labels.get(field.id) ?? field.key }))}
        onValueChange={id => setIds(current => [...current, id])} />}</Field>
      {selectedTab && !fits && <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('sheets.mappingWidth')}</p>}
    </div>
    {stale || code === 'validation.google_sheets_tab'
      ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t(stale ? 'sheets.mappingStale' : 'sheets.mappingInvalidTab')}</p>
      : <RequestError error={error} />}
    <div className="flex flex-wrap justify-end gap-2">
      {mapping?.enabled && !stale && <Button variant="secondary" disabled={busy} onClick={() => void save({ enabled: false })}>{t('sheets.pauseMapping')}</Button>}
      <Dialog.Close asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
      {stale ? <Button onClick={reload}>{t('settings.reload')}</Button>
        : <Button type="submit" disabled={busy || !fits || !ids.length}>{t('sheets.saveMapping')}</Button>}
    </div>
  </form>
}

function MappingDialog({ formId, close }: { readonly formId: string; readonly close: () => void }) {
  const { t } = useMessages()
  const { formGoogleSheetsMapping } = useApi()
  const load = useCallback((signal: AbortSignal) => formGoogleSheetsMapping(formId, signal), [formGoogleSheetsMapping, formId])
  const [state, reload] = useResource(load)
  const [saved, setSaved] = useState(false)
  const unavailable = state.kind === 'error' && state.error instanceof WrongformApiError && state.error.status === 404
  return <Dialog.Content className="w-full max-w-xl">
    <Dialog.Title>{t('sheets.mappingTitle')}</Dialog.Title>
    <Dialog.Description>{t('sheets.mappingDescription')}</Dialog.Description>
    {saved && <p role="status" className="m-0 text-sm text-(--wf-color-success)">{t('sheets.mappingSaved')}</p>}
    {state.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {unavailable && <p>{t('sheets.mappingUnavailable')}</p>}
    {state.kind === 'error' && !unavailable && <div className="grid justify-items-start gap-2">
      <RequestError error={state.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {state.kind === 'ready' && (!state.value.value.spreadsheetId
      ? <Link href={settingsPath}>{t('sheets.connect')}</Link>
      : state.value.value.publicationId && <MappingFields formId={formId} initial={state.value} reload={reload} saved={() => { setSaved(true); reload() }} />)}
    {(state.kind !== 'ready' || !state.value.value.spreadsheetId || !state.value.value.publicationId) && <Button variant="secondary" onClick={close}>{t('settings.close')}</Button>}
  </Dialog.Content>
}

function MappingTrigger({ formId }: { readonly formId: string }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('sheets.mappingTitle')}</Button></Dialog.Trigger>
    {open && <MappingDialog formId={formId} close={() => setOpen(false)} />}
  </Dialog.Root>
}

export function FormGoogleSheetsMapping({ formId, workspaceId }: { readonly formId: string; readonly workspaceId: string }) {
  const tenantId = useActiveTenantId()
  const manager = useTenantPermissions().includes('tenant:manage')
  const canRead = useWorkspacePermission('submissions:read', workspaceId)
  const canExport = useWorkspacePermission('submissions:export', workspaceId)
  return tenantId && manager && canRead && canExport ? <MappingTrigger key={tenantId + formId} formId={formId} /> : null
}
