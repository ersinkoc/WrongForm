import type { Revision, TenantRetentionPolicy } from '@wrongform/sdk'
import { Accordion, Button, Card, Field, Input, Skeleton, Switch } from '@wrongform/ui'
import { useState } from 'react'
import { isStale, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function RetentionPolicySettings() {
  const { t } = useMessages()
  return <Card className="min-w-0">
    <Accordion.Root type="single" collapsible>
      <Accordion.Item value="retention">
        <Accordion.Header><Accordion.Trigger>{t('retentionPolicy.title')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><RetentionPolicyEditor /></Accordion.Content>
      </Accordion.Item>
    </Accordion.Root>
  </Card>
}

function RetentionPolicyEditor() {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantRetentionPolicy)
  const [saved, setSaved] = useState<Revision<TenantRetentionPolicy> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-20 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid justify-items-start gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const record = saved ?? resource.value
  return <RetentionForm key={record.etag} record={record} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function RetentionForm({ record, saved, onSaved, reload }: {
  readonly record: Revision<TenantRetentionPolicy>
  readonly saved: boolean
  readonly onSaved: (policy: Revision<TenantRetentionPolicy>) => void
  readonly reload: () => void
}) {
  const { t, formatNumber } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const { minimumDays: current, maximumNewRuleDays } = record.value
  const maxDays = maximumNewRuleDays ?? Number.MAX_SAFE_INTEGER
  const [enabled, setEnabled] = useState(current !== null)
  const [text, setText] = useState(current === null ? '' : String(current))
  const minimumDays = enabled ? Number(text) : null
  const valid = minimumDays === null || (Number.isSafeInteger(minimumDays) && minimumDays > 0 && minimumDays <= maxDays)
  const changed = minimumDays !== current
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (valid && changed) void run(async () => onSaved(await client.updateTenantRetentionPolicy(minimumDays, record.etag)))
  }}>
    <Field label={t('retentionPolicy.enable')} description={t('retentionPolicy.effect')}
      className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 [&>div]:col-span-2">
      {control => <Switch {...control} checked={enabled} onCheckedChange={setEnabled} disabled={busy} />}
    </Field>
    {enabled && <Field label={t('retentionPolicy.days')} required
      description={maximumNewRuleDays === null ? undefined : t('retentionPolicy.maximum', { days: formatNumber(maximumNewRuleDays) })}>
      {control => <Input {...control} type="number" min={1} max={maxDays} step={1} className="max-w-40"
        value={text} onChange={event => setText(event.currentTarget.value)} disabled={busy} />}
    </Field>}
    <RequestError error={error} />
    {saved && !changed && <p className="m-0 text-sm" role="status">{t('retentionPolicy.saved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={!valid || !changed || busy}>{t('settings.save')}</Button>
      {isStale(error) && <Button variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}
