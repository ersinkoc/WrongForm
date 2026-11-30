import { Badge } from '@wrongform/ui'
import type { TenantPlugin } from '@wrongform/sdk'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import styles from '../../app.module.css'

export default function Plugins() {
  const client = useApi()
  const { t, locale } = useMessages()
  const name = (plugin: TenantPlugin) => plugin.displayName[locale] ?? plugin.displayName.en ?? plugin.id
  function status(plugin: TenantPlugin) {
    if (plugin.status === 'failed') return <Badge tone="danger">{t('plugins.failed')}</Badge>
    if (plugin.status !== 'installed' || (plugin.configuredEnabled && !plugin.enabled)) return <Badge>{t('plugins.unavailable')}</Badge>
    return <Badge tone={plugin.enabled ? 'success' : 'neutral'}>{t(plugin.enabled ? 'plugins.enabled' : 'plugins.disabled')}</Badge>
  }
  return <PagedTable title={t('navigation.plugins')} empty={t('plugins.empty')} load={client.plugins} columns={[
    { id: 'name', header: t('navigation.plugins'), rowHeader: true, cell: plugin => <div>{name(plugin)}
      <p className={styles.tableDescription}>{plugin.description[locale] ?? plugin.description.en}</p></div> },
    { id: 'version', header: t('plugins.version'), cell: plugin => plugin.version },
    { id: 'status', header: t('plugins.status'), cell: status },
  ]} />
}
