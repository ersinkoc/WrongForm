import { Button, Card } from '@wrongform/ui'
import { useCallback } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import styles from '../../app.module.css'

export default function Organization() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const load = useCallback((signal: AbortSignal) => Promise.all([client.tenant(signal), client.usage(signal)]), [client])
  const [data, retry] = useResource(load)
  if (data.kind === 'loading') return <><h1>{t('navigation.general')}</h1><p role="status">{t('app.loading')}</p></>
  if (data.kind === 'error') return <><h1>{t('navigation.general')}</h1><RequestError error={data.error} />
    <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>
  const [tenant, { usage, limits }] = data.value
  return <>
    <h1>{tenant.name}</h1>
    <div className={styles.stats}>
      <Card><dl><dt>{t('tenant.plan')}</dt><dd>{tenant.planId}</dd></dl></Card>
      <Card><dl><dt>{t('tenant.members')}</dt><dd>{formatNumber(usage.members)}</dd></dl></Card>
      <Card><dl><dt>{t('tenant.limit')}</dt><dd>{limits.members === null ? t('app.unlimited') : formatNumber(limits.members)}</dd></dl></Card>
    </div>
    <Card>
      <dl className={styles.details}>
        <div><dt>{t('tenant.locale')}</dt><dd>{tenant.settings.locale}</dd></div>
        <div><dt>{t('tenant.timezone')}</dt><dd>{tenant.settings.timezone}</dd></div>
      </dl>
    </Card>
  </>
}
