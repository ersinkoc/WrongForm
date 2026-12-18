import { v } from '@oxog/vld'
import { WrongformApiError } from '@wrongform/sdk'
import { Badge, Button, Card, GridIcon } from '@wrongform/ui'
import { useEffect, useId, useRef, useState } from 'react'
import { RequestError, useActiveTenantId, useApi, useResource, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { SettingsDialog, SettingsForm, TextField } from './settings-form.js'

const sheetsOrigin = 'https://docs.google.com'
const fileId = /^[A-Za-z0-9_-]{1,128}$/u
const goToGoogle = (url: string) => window.location.assign(url)

function parseSpreadsheetId(value: string) {
  if (fileId.test(value)) return value
  const url = URL.parse(value)
  if (url?.origin !== sheetsOrigin || url.username || url.password) return undefined
  return /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{1,128})(?:\/|$)/u.exec(url.pathname)?.[1]
}

const targetSchema = v.strictObject({
  target: v.string().trim().max(2048).transform(value => parseSpreadsheetId(value) ?? '').pipe(v.string().min(1)),
})

function SpreadsheetTabs({ spreadsheetId }: { readonly spreadsheetId: string }) {
  const { t } = useMessages()
  const { googleSheetsTabs } = useApi()
  const [tabs, retry] = useResource(googleSheetsTabs)
  const file = tabs.kind === 'ready' && tabs.value.spreadsheetId === spreadsheetId ? tabs.value : null
  const fileUrl = `${sheetsOrigin}/spreadsheets/d/${spreadsheetId}/edit`
  const linkStyle = 'break-words rounded-sm text-(--wf-color-primary) underline-offset-4 hover:underline'
  return <div className="grid min-w-0 gap-3">
    <a className={linkStyle} href={fileUrl} target="_blank" rel="noreferrer">{file?.title || t('sheets.openFile')}</a>
    {tabs.kind === 'loading' && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('sheets.loadingTabs')}</p>}
    {tabs.kind === 'error' && <div className="flex flex-wrap items-center gap-2">
      <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('sheets.unavailable')}</p>
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
    </div>}
    {file && (file.tabs.length ? <ul aria-label={t('sheets.tabs')} className="m-0 flex max-h-40 list-none flex-wrap gap-2 overflow-auto p-0">
      {file.tabs.map(tab => <li key={tab.sheetId} className="min-w-0 max-w-full rounded-lg border border-(--wf-color-border) px-3 py-1.5 text-sm">
        <a className={linkStyle} href={fileUrl + '#gid=' + tab.sheetId} target="_blank" rel="noreferrer">{tab.title}</a>
      </li>)}
    </ul> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('sheets.emptyTabs')}</p>)}
  </div>
}

function ConsentDialog({ title, navigate, close }: {
  readonly title: string
  readonly navigate: (url: string) => void
  readonly close: () => void
}) {
  const { t } = useMessages()
  const { authorizeGoogleSheets } = useApi()
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  return <SettingsDialog title={title} close={close}>
    <p className="m-0 text-sm text-(--wf-color-muted)">{t('sheets.fileHelp')}</p>
    <SettingsForm initial={{ target: '' }} schema={targetSchema} invalidMessage={t('sheets.invalidFile')}
      submitLabel={t('sheets.continue')} save={async ({ target }) => {
        const controller = new AbortController()
        pending.current = controller
        const { authorizationUrl } = await authorizeGoogleSheets(target, controller.signal)
        controller.signal.throwIfAborted()
        navigate(authorizationUrl)
      }}>
      {form => <TextField form={form} name="target" label={t('sheets.file')} autoComplete="off" required />}
    </SettingsForm>
  </SettingsDialog>
}

function ConnectionCard({ navigate }: { readonly navigate: (url: string) => void }) {
  const { t } = useMessages()
  const titleId = useId()
  const { googleSheetsConnection } = useApi()
  const [connection, retry] = useResource(googleSheetsConnection)
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState(() => new URLSearchParams(location.search).get('sheets'))
  if (connection.kind === 'loading') return null
  if (connection.kind === 'error' && connection.error instanceof WrongformApiError && connection.error.status === 404) return null
  const current = connection.kind === 'ready' ? connection.value : null
  const action = current?.connected ? t('sheets.replace') : t('sheets.connect')

  return <Card role="region" aria-labelledby={titleId} className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--wf-color-background) text-(--wf-color-primary)"><GridIcon /></span>
        <div className="grid min-w-0 gap-1">
          <h2 id={titleId} className="m-0 text-lg font-semibold">{t('sheets.title')}</h2>
          {current && <div><Badge tone={current.connected ? 'success' : 'neutral'}>{t(current.connected ? 'sheets.connected' : 'sheets.disconnected')}</Badge></div>}
        </div>
      </div>
      {current ? <Button variant={current.connected ? 'secondary' : 'primary'} onClick={() => { setResult(null); setOpen(true) }}>{action}</Button>
        : <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>}
    </div>
    {connection.kind === 'error' && <RequestError error={connection.error} />}
    {result === 'cancelled' && <p className="m-0 text-sm" role="alert">{t('sheets.cancelled')}</p>}
    {result === 'unavailable' && <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('sheets.unavailable')}</p>}
    {current?.connected && <SpreadsheetTabs key={current.spreadsheetId} spreadsheetId={current.spreadsheetId} />}
    {open && <ConsentDialog title={action} navigate={navigate} close={() => setOpen(false)} />}
  </Card>
}

export function GoogleSheetsSettings({ navigate = goToGoogle }: { readonly navigate?: (url: string) => void }) {
  const tenantId = useActiveTenantId()
  const permissions = useTenantPermissions()
  return tenantId && permissions.includes('tenant:manage') ? <ConnectionCard key={tenantId} navigate={navigate} /> : null
}
