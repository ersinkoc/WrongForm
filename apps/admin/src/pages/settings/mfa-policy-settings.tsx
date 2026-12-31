import { tenantMfaMethods, WrongformApiError } from '@wrongform/sdk'
import type { Revision, TenantMfaMethod, TenantMfaPolicy, TenantMfaRoleOption } from '@wrongform/sdk'
import { Accordion, Badge, Button, Card, CheckboxGroup, RadioGroup, Skeleton } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { isStale, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { accountSecurityPath, Link, organizationSectionPath, tenantSignInContinuation } from '../../router.js'

interface Organization {
  readonly tenantId: string
  readonly tenantSlug: string
}

type Scope = 'optional' | 'required' | 'roles'
const scopes: readonly Scope[] = ['optional', 'required', 'roles']

function sameChoices(first: readonly string[], second: readonly string[]) {
  return first.length === second.length && first.every(value => second.includes(value))
}

export function MfaPolicySettings({ organization }: { readonly organization: Organization }) {
  const { t } = useMessages()
  return <Card className="min-w-0">
    <Accordion.Root type="single" collapsible>
      <Accordion.Item value="policy">
        <Accordion.Header><Accordion.Trigger>{t('mfaPolicy.title')}</Accordion.Trigger></Accordion.Header>
        <Accordion.Content><MfaPolicyEditor organization={organization} /></Accordion.Content>
      </Accordion.Item>
    </Accordion.Root>
  </Card>
}

function MfaPolicyEditor({ organization }: { readonly organization: Organization }) {
  const { t } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.tenantMfaPolicy)
  const [saved, setSaved] = useState<Revision<TenantMfaPolicy> | null>(null)
  if (resource.kind === 'loading') return <Skeleton className="h-24 rounded-xl" />
  if (resource.kind === 'error') return <div className="grid gap-3">
    <RequestError error={resource.error} />
    <Button variant="secondary" className="justify-self-start" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const record = saved ?? resource.value
  return <MfaPolicyForm key={record.etag} organization={organization} record={record} saved={saved !== null} onSaved={setSaved}
    reload={() => { setSaved(null); reload() }} />
}

function MfaPolicyForm({ organization, record, saved, onSaved, reload }: {
  readonly organization: Organization
  readonly record: Revision<TenantMfaPolicy>
  readonly saved: boolean
  readonly onSaved: (record: Revision<TenantMfaPolicy>) => void
  readonly reload: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const { requirement, methods: originalMethods, availableMethods } = record.value
  const originalScope = typeof requirement === 'string' ? requirement : 'roles'
  const originalRoles = typeof requirement === 'object' ? requirement.requiredForRoles : []
  const [scope, setScope] = useState<Scope>(originalScope)
  const [roles, setRoles] = useState(originalRoles)
  const [methods, setMethods] = useState(originalMethods)
  const enabled = scope !== 'optional'
  const changed = scope !== originalScope || !sameChoices(methods, originalMethods) || (scope === 'roles' && !sameChoices(roles, originalRoles))
  const ready = methods.length > 0 && (!enabled || methods.every(method => availableMethods.includes(method))) &&
    (scope !== 'roles' || (roles.length > 0 && roles.length <= 200))
  const continueVerification = error instanceof WrongformApiError && error.code === 'validation.tenant_mfa_activation_signin_required'
    ? tenantSignInContinuation('auth.tenant_mfa_required', organization, organizationSectionPath('security')) : null
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (!changed || !ready) return
    const next = scope === 'roles' ? { requiredForRoles: roles } : scope
    void run(async () => onSaved(await client.updateTenantMfaPolicy({ requirement: next, methods }, record.etag)))
  }}>
    <div><Badge tone={originalScope === 'optional' ? 'neutral' : 'success'}>{t(`mfaPolicy.scope.${originalScope}`)}</Badge></div>
    <div className="grid gap-2">
      <span className="font-medium">{t('mfaPolicy.scope')}</span>
      <RadioGroup aria-label={t('mfaPolicy.scope')} value={scope} disabled={busy} options={scopes.map(value => ({
        value, label: t(`mfaPolicy.scope.${value}`),
      }))} onValueChange={value => {
        const next = scopes.find(option => option === value)
        if (!next) return
        if (next === 'optional') setMethods(originalMethods)
        else if (!enabled) setMethods(methods.filter(method => availableMethods.includes(method)))
        setScope(next)
      }} />
    </div>
    {scope === 'roles' && <EligibleRoles selected={roles} onChange={setRoles} disabled={busy} />}
    {enabled && <div className="grid gap-2">
      <span className="font-medium">{t('mfaPolicy.methods')}</span>
      <CheckboxGroup aria-label={t('mfaPolicy.methods')} value={methods} options={tenantMfaMethods.map(value => {
        const available = availableMethods.includes(value)
        return {
          value,
          label: available ? t(`mfaPolicy.method.${value}`) : t('mfaPolicy.unavailable', { method: t(`mfaPolicy.method.${value}`) }),
          disabled: busy || (!available && !methods.includes(value)),
        }
      })} onValueChange={value => setMethods(value.filter((method): method is TenantMfaMethod => tenantMfaMethods.some(candidate => candidate === method)))} />
    </div>}
    <RequestError error={error} />
    {continueVerification && <div className="flex flex-wrap gap-3">
      <Link className="underline" href={continueVerification.href}>{t('workspaceEntry.verifySignIn')}</Link>
      <Link className="underline" href={accountSecurityPath}>{t('workspaceEntry.accountSecurity')}</Link>
    </div>}
    {saved && !changed && <p className="m-0 text-sm" role="status">{t('mfaPolicy.saved')}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy || !changed || !ready}>{t('settings.save')}</Button>
      {(!ready || isStale(error)) && <Button type="button" variant="secondary" disabled={busy} onClick={reload}>{t('settings.reload')}</Button>}
    </div>
  </form>
}

interface RoleSelection {
  readonly selected: readonly string[]
  readonly onChange: (selection: string[]) => void
  readonly disabled: boolean
}

function EligibleRoles(props: RoleSelection) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.tenantMfaRoleOptions(null, signal), [client])
  const [result, reload] = useResource(load)
  if (result.kind === 'loading') return <Skeleton className="h-16 rounded-xl" />
  if (result.kind === 'error') return <div className="grid gap-2">
    <RequestError error={result.error} /><Button type="button" variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  return <RoleOptions {...props} first={result.value} />
}

function RoleOptions({ selected, onChange, disabled, first }: RoleSelection & {
  readonly first: { readonly items: readonly TenantMfaRoleOption[]; readonly nextCursor: string | null }
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [items, setItems] = useState(first.items)
  const [cursor, setCursor] = useState(first.nextCursor)
  const options = items.map(({ key, name }) => ({ value: key, label: name, disabled }))
  return <div className="grid min-w-0 gap-2">
    <span className="font-medium">{t('mfaPolicy.roles')}</span>
    <CheckboxGroup aria-label={t('mfaPolicy.roles')} options={options} value={selected} onValueChange={onChange} />
    <RequestError error={error} />
    {cursor && <Button type="button" variant="secondary" disabled={busy || disabled} className="justify-self-start" onClick={() => void run(async () => {
      const next = await client.tenantMfaRoleOptions(cursor)
      setItems(previous => [...previous, ...next.items])
      setCursor(next.nextCursor)
    })}>{t('mfaPolicy.moreRoles')}</Button>}
  </div>
}
