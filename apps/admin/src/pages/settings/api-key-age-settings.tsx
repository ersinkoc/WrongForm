import { v } from '@oxog/vld'
import { Button, Card, Skeleton } from '@wrongform/ui'
import type { Revision, TenantApiKeyPolicy } from '@wrongform/sdk'
import { useState } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { SettingsForm, TextField } from './settings-form.js'
import styles from './settings.module.css'

const fields = v.strictObject({
  maxDays: v.string().trim().refine(value => !value || (/^[1-9][0-9]{0,4}$/u.test(value) && Number(value) <= 36_500)),
})

export function ApiKeyAgeSettings({ onSaved }: { readonly onSaved: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantApiKeyPolicy)
  const [saved, setSaved] = useState<Revision<TenantApiKeyPolicy> | null>(null)
  const record = resource.kind === 'ready' ? saved ?? resource.value : null
  return <Card className={`${styles.settingsCard} grid min-w-0 gap-4`}>
    <div><h2 className="m-0 text-lg font-semibold">{t('keys.ageTitle')}</h2>
      <p className="mt-1 mb-0 text-sm text-(--wf-color-muted)">{t('keys.ageHint')}</p>
    </div>
    {resource.kind === 'loading' && <Skeleton className="h-20 rounded-xl" />}
    {resource.kind === 'error' && <div>
      <RequestError error={resource.error} />
      <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {record && <SettingsForm key={record.etag} initial={{ maxDays: record.value.maxDays?.toString() ?? '' }} schema={fields}
      save={async ({ maxDays }) => {
        setSaved(await client.updateTenantApiKeyPolicy(maxDays ? Number(maxDays) : null, record.etag))
        onSaved()
      }}>
      {form => <TextField form={form} name="maxDays" label={t('keys.ageDays')} type="number" min={1} max={36_500} step={1} />}
    </SettingsForm>}
    {saved && <p className="m-0 text-sm" role="status">{t('keys.ageSaved')}</p>}
    {record && <Button variant="secondary" className="justify-self-start" onClick={() => { setSaved(null); reload() }}>
      {t('settings.reload')}
    </Button>}
  </Card>
}
