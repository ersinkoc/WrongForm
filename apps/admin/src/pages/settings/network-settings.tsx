import { Accordion, Badge, Button, Card, Field, Skeleton, Textarea } from '@wrongform/ui'
import type { Revision, TenantNetworkPolicy } from '@wrongform/sdk'
import { useState } from 'react'
import { isStale, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function NetworkSettings() {
  const { t } = useMessages()
  return <Card className="min-w-0">
    <Accordion.Root type="single" collapsible>
      <Accordion.Item value="networks">
        <Accordion.Header><Accordion.Trigger>{t('network.title')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><NetworkPolicyEditor /></Accordion.Content>
      </Accordion.Item>
    </Accordion.Root>
  </Card>
}

function NetworkPolicyEditor() {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantNetworkPolicy)
  const [saved, setSaved] = useState<Revision<TenantNetworkPolicy> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-28 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" className="justify-self-start" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const record = saved ?? resource.value
  return <NetworkPolicyForm key={record.etag} record={record} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function NetworkPolicyForm({ record, saved, onSaved, reload }: {
  readonly record: Revision<TenantNetworkPolicy>
  readonly saved: boolean
  readonly onSaved: (record: Revision<TenantNetworkPolicy>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const stored = record.value.ipAllowlist
  const [draft, setDraft] = useState(stored.join('\n'))
  const ranges = draft.split('\n').map(line => line.trim()).filter(Boolean)
  const changed = ranges.join('\n') !== stored.join('\n')
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (changed) void run(async () => onSaved(await client.updateTenantNetworkPolicy(ranges, record.etag)))
  }}>
    <div><Badge tone={stored.length ? 'success' : 'neutral'}>{t(stored.length ? 'network.restricted' : 'network.open')}</Badge></div>
    <Field label={t('network.ranges')} description={t('network.hint')}>
      {control => <Textarea {...control} rows={4} maxLength={8192} className="min-w-0 font-mono"
        placeholder={'192.0.2.0/24\n2001:db8::/32'} spellCheck={false} autoCapitalize="none" disabled={busy}
        value={draft} onChange={event => setDraft(event.currentTarget.value)} />}
    </Field>
    <RequestError error={error} />
    {saved && !changed && <p role="status" className="m-0 text-sm">{t('network.saved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={!changed || busy}>{t('settings.save')}</Button>
      {isStale(error) && <Button type="button" variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}
