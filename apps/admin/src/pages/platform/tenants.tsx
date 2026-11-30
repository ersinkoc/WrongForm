import { Badge } from '@wrongform/ui'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'

export default function Tenants() {
  const client = useApi()
  const { t } = useMessages()
  return <PagedTable title={t('navigation.platform')} empty={t('platform.empty')} load={client.platformTenants} columns={[
    { id: 'name', header: t('platform.name'), rowHeader: true, cell: tenant => tenant.name },
    { id: 'slug', header: t('platform.slug'), cell: tenant => tenant.slug },
    { id: 'plan', header: t('tenant.plan'), cell: tenant => tenant.planId },
    { id: 'status', header: t('platform.status'), cell: tenant => <Badge tone={tenant.status === 'active' ? 'success' : 'neutral'}>
      {t(`platform.${tenant.status}`)}</Badge> },
  ]} />
}
