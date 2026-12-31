import { Accordion, Badge, Button, Card, Field, Skeleton, Switch } from '@wrongform/ui'
import { WrongformApiError } from '@wrongform/sdk'
import type { Revision, TenantSsoPolicy } from '@wrongform/sdk'
import { useState } from 'react'
import { isStale, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { Link, organizationSectionPath, workAccountLoginPath } from '../../router.js'

export function SsoPolicySettings({ tenant }: { readonly tenant: string }) {
  const { t } = useMessages()
  return <Card className="min-w-0">
    <Accordion.Root type="single" collapsible>
      <Accordion.Item value="policy">
        <Accordion.Header><Accordion.Trigger>{t('ssoPolicy.title')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><SsoPolicyEditor tenant={tenant} /></Accordion.Content>
      </Accordion.Item>
    </Accordion.Root>
  </Card>
}

function SsoPolicyEditor({ tenant }: { readonly tenant: string }) {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantSsoPolicy)
  const [saved, setSaved] = useState<Revision<TenantSsoPolicy> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-24 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" className="justify-self-start" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const record = saved ?? resource.value
  return <SsoPolicyForm key={record.etag} tenant={tenant} record={record} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function SsoPolicyForm({ tenant, record, saved, onSaved, reload }: {
  readonly tenant: string
  readonly record: Revision<TenantSsoPolicy>
  readonly saved: boolean
  readonly onSaved: (record: Revision<TenantSsoPolicy>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const { required: current, hasVerifiedDomain, hasProvider } = record.value
  const [required, setRequired] = useState(current)
  const ready = hasVerifiedDomain && hasProvider
  const changed = required !== current
  const continueWithWork = error instanceof WrongformApiError && error.code === 'validation.tenant_sso_activation_signin_required'
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (changed && (!required || ready)) void run(async () => onSaved(await client.updateTenantSsoPolicy(required, record.etag)))
  }}>
    <div><Badge tone={current ? 'success' : 'neutral'}>{t(current ? 'ssoPolicy.required' : 'ssoPolicy.optional')}</Badge></div>
    <Field label={t('ssoPolicy.toggle')} description={t('ssoPolicy.hint')} className="!flex items-center justify-between gap-3">
      {control => <Switch {...control} checked={required} onCheckedChange={setRequired} disabled={busy || (!ready && !current)} />}
    </Field>
    {(!hasVerifiedDomain || !hasProvider) && <ul className="m-0 list-disc ps-5 text-sm text-(--wf-color-muted)">
      {!hasVerifiedDomain && <li>{t('ssoPolicy.missingDomain')}</li>}
      {!hasProvider && <li>{t('ssoPolicy.missingProvider')}</li>}
    </ul>}
    <RequestError error={error} />
    {continueWithWork && <Link className="justify-self-start underline" href={workAccountLoginPath(tenant, organizationSectionPath('sign-in'))}>
      {t('workspaceEntry.workSignIn')}
    </Link>}
    {saved && !changed && <p className="m-0 text-sm" role="status">{t('ssoPolicy.saved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy || !changed || (required && !ready)}>{t('settings.save')}</Button>
      {(!ready || isStale(error)) && <Button type="button" variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}
