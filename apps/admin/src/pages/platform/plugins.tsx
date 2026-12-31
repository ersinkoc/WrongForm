import { Badge, Button } from '@wrongform/ui'
import type { PlatformPlugin } from '@wrongform/sdk'
import { useMemo, useState } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { everyPage, ListFilter, PagedTable } from '../paged-table.js'
import { localText } from '../settings/plugin-config.js'
import { SettingsDialog } from '../settings/settings-form.js'
import styles from '../../app.module.css'
import operations from './operations.module.css'

const errorLabels: Readonly<Record<string, Message>> = {
  'plugin.permissions_pending': 'platformPlugins.pending',
  'plugin.restart_required': 'platformPlugins.restart',
  'plugin.permissions_unapproved': 'platformPlugins.unapproved',
  'plugin.dependency_disabled': 'platformPlugins.dependency',
  'plugin.verification_failed': 'platformPlugins.verificationFailed',
  'plugin.start_failed': 'platformPlugins.startFailed',
  'plugin.start_pending': 'platformPlugins.startPending',
  'plugin.not_configured': 'platformPlugins.notConfigured',
}

function InstallationState({ plugin }: { readonly plugin: PlatformPlugin }) {
  const { t } = useMessages()
  const detail = plugin.error ? errorLabels[plugin.error] : undefined
  return <>
    <Badge tone={plugin.status === 'installed' ? 'success' : plugin.status === 'failed' ? 'danger' : 'neutral'}>
      {t(`platformPlugins.${plugin.status}`)}
    </Badge>
    {plugin.error && <p className={styles.tableDescription}>{detail ? t(detail) : <code>{plugin.error}</code>}</p>}
  </>
}

function PermissionList({ title, permissions }: { readonly title: string; readonly permissions: readonly string[] }) {
  const { t } = useMessages()
  return <section className={operations.permissionList}>
    <h2>{title}</h2>
    {permissions.length > 0 ? <ul>{permissions.map(permission => <li key={permission}><code>{permission}</code></li>)}</ul> : <p>{t('app.none')}</p>}
  </section>
}

function ReviewPermissions({ plugin, complete }: { readonly plugin: PlatformPlugin; readonly complete: () => void }) {
  const client = useApi()
  const { t, locale } = useMessages()
  const { busy, error, run } = useAction()
  const approved = new Set(plugin.approvedPermissions)
  const candidate = plugin.status === 'disabled' && plugin.error === 'plugin.permissions_pending' ? plugin.candidate : null
  const description = localText(plugin.description ?? {}, locale, '')
  return <>
    {description && <p>{description}</p>}
    <dl className={styles.details}>
      <div><dt>{t('platformPlugins.id')}</dt><dd><code>{plugin.id}</code></dd></div>
      {plugin.packageName && <div><dt>{t('platformPlugins.package')}</dt><dd><code>{plugin.packageName}</code></dd></div>}
      <div><dt>{t('plugins.version')}</dt><dd>{plugin.version}</dd></div>
      <div><dt>{t('platformPlugins.trust')}</dt><dd>{t(`platformPlugins.${plugin.trust}`)}</dd></div>
      <div><dt>{t('plugins.status')}</dt><dd><InstallationState plugin={plugin} /></dd></div>
    </dl>
    <PermissionList title={t('platformPlugins.approved')} permissions={plugin.approvedPermissions} />
    <PermissionList title={t('platformPlugins.requested')} permissions={plugin.requestedPermissions} />
    {candidate && <>
      <PermissionList title={t('platformPlugins.added')} permissions={plugin.requestedPermissions.filter(permission => !approved.has(permission))} />
      <p>{t('platformPlugins.approvalHelp')}</p>
      <RequestError error={error} />
      <Button disabled={busy} onClick={() => void run(async () => {
        await client.approvePlatformPlugin(plugin.id, candidate)
        complete()
      })}>{t('platformPlugins.approve')}</Button>
    </>}
  </>
}

export default function PlatformPlugins() {
  const client = useApi()
  const { t, locale } = useMessages()
  const [selected, select] = useState<PlatformPlugin | null>(null)
  const [generation, refresh] = useState(0)
  const [approved, setApproved] = useState(false)
  const [query, setQuery] = useState('')
  const load = useMemo(() => everyPage(client.platformPlugins), [client])
  const search = query.trim().toLocaleLowerCase(locale)
  const name = (plugin: PlatformPlugin) => localText(plugin.displayName ?? {}, locale, plugin.id)
  const reload = () => refresh(previous => previous + 1)
  return <>
    <PagedTable key={generation} title={t('navigation.platformPlugins')} empty={t('plugins.empty')} load={load} filter={{
      keep: plugin => [name(plugin), localText(plugin.description ?? {}, locale, ''), plugin.id, plugin.packageName ?? '']
        .some(text => text.toLocaleLowerCase(locale).includes(search)),
      empty: t('plugins.noMatch'), emptyHelp: t('plugins.noMatchHelp'),
      controls: (shown, total) => <ListFilter label={t('plugins.search')} query={query} onQuery={setQuery} shown={shown} total={total} />,
    }}
      action={<Button variant="secondary" onClick={() => { setApproved(false); reload() }}>{t('platformPlugins.refresh')}</Button>} columns={[
        { id: 'name', header: t('navigation.plugins'), rowHeader: true, cell: plugin => <div>{name(plugin)}
          <p className={styles.tableDescription}><code>{plugin.id}</code></p></div> },
        { id: 'version', header: t('plugins.version'), cell: plugin => plugin.version },
        { id: 'status', header: t('plugins.status'), stack: 'end', cell: plugin => <InstallationState plugin={plugin} /> },
        { id: 'action', header: t('settings.action'), stack: 'end', cell: plugin => <Button variant="secondary" onClick={() => select(plugin)}
          aria-label={`${t('plugins.details')} · ${name(plugin)}`}>{t('plugins.details')}</Button> },
      ]} />
    {approved && <p role="status">{t('platformPlugins.approvalSaved')}</p>}
    {selected && <SettingsDialog title={name(selected)} close={() => select(null)}>
      <ReviewPermissions plugin={selected} complete={() => { select(null); setApproved(true); reload() }} />
    </SettingsDialog>}
  </>
}
