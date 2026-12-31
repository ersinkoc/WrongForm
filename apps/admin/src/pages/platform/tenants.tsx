import { FormProvider, useWatch } from '@oxog/formkeeper/react'
import { v } from '@oxog/vld'
import { Badge, Button } from '@wrongform/ui'
import type { PlatformTenant, Revision } from '@wrongform/sdk'
import { useCallback, useMemo, useRef, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { Link } from '../../router.js'
import { PagedTable } from '../paged-table.js'
import { ChoiceField, RecordDetails, SettingsDialog, SettingsForm, TextField } from '../settings/settings-form.js'

const editable = { name: v.string().trim().min(1).max(160), planId: v.string().min(1) }
const slug = v.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u)
const tenantInput = { ...editable, slug }
const createTenant = v.union([
  v.strictObject({ ...tenantInput, ownerMethod: v.literal('account'),
    ownerUserId: v.string().trim().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u), ownerEmail: v.string() }),
  v.strictObject({ ...tenantInput, ownerMethod: v.literal('invite'),
    ownerUserId: v.string(), ownerEmail: v.string().trim().toLowerCase().max(254).email() }),
])
const updateTenant = v.strictObject({ ...editable, slug, status: v.enum(['active', 'suspended']) })

function OwnerFields({ form }: Pick<Parameters<typeof ChoiceField>[0], 'form'>) {
  const { t } = useMessages()
  const invites = useWatch<unknown>('ownerMethod') === 'invite'
  const methods = [{ value: 'account', label: t('platform.ownerExisting') }, { value: 'invite', label: t('platform.ownerInvite') }]
  return <>
    <ChoiceField form={form} name="ownerMethod" label={t('platform.firstOwner')} options={methods} />
    {invites
      ? <TextField key="email" form={form} name="ownerEmail" label={t('platform.ownerEmail')} type="email" maxLength={254} required />
      : <TextField key="account" form={form} name="ownerUserId" label={t('platform.ownerId')} required />}
  </>
}

function TenantForm({ record, complete }: { readonly record?: Revision<PlatformTenant>; readonly complete: () => void }) {
  const client = useApi()
  const { t } = useMessages()
  const loadPlans = useCallback((signal: AbortSignal) => collectPages(client.platformPlans, signal), [client])
  const [plans, retry] = useResource(loadPlans)
  const tenant = record?.value
  if (tenant?.status === 'deleted') return <p>{t('error.deletedTenant')}</p>
  if (plans.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (plans.kind === 'error') return <><RequestError error={plans.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>
  if (!plans.value.length) return <p>{t('platform.noPlans')} <Link href="/admin/platform/plans">{t('navigation.platformPlans')}</Link></p>

  const options = plans.value.map(plan => ({ value: plan.id, label: `${plan.name} · ${plan.id}` }))
  const statusOptions = [{ value: 'active', label: t('platform.active') }, { value: 'suspended', label: t('platform.suspended') }]
  return <SettingsForm initial={{ name: tenant?.name ?? '', slug: tenant?.slug ?? '', planId: tenant?.planId ?? '',
    ...(tenant ? { status: tenant.status } : { ownerMethod: 'account', ownerUserId: '', ownerEmail: '' }) }}
    schema={v.union([createTenant, updateTenant])} save={async (input, requestKey) => {
      if (record && 'status' in input) {
        const { name, planId, status } = input
        await client.updatePlatformTenant(record.value.id, { name,
          ...(planId !== record.value.planId && { planId }), ...(status !== record.value.status && { status }) }, record.etag)
      } else if (!record && 'ownerMethod' in input) {
        const { name, slug, planId } = input
        const owner = input.ownerMethod === 'invite' ? { ownerEmail: input.ownerEmail } : { ownerUserId: input.ownerUserId }
        await client.createPlatformTenant({ name, slug, planId, ...owner }, requestKey)
      }
      complete()
    }}>
    {form => <>
      <TextField form={form} name="name" label={t('settings.name')} maxLength={160} required />
      <TextField form={form} name="slug" label={t('platform.slug')} maxLength={48} readOnly={!!tenant} required />
      <ChoiceField form={form} name="planId" label={t('tenant.plan')} options={options} />
      {tenant ? <ChoiceField form={form} name="status" label={t('platform.status')} options={statusOptions} />
        : <FormProvider form={form}><OwnerFields form={form} /></FormProvider>}
    </>}
  </SettingsForm>
}

function OwnerInvitation({ id }: { readonly id: string }) {
  const client = useApi()
  const { t } = useMessages()
  const load = useCallback((signal: AbortSignal) => client.platformOwnerInvitation(id, signal), [client, id])
  const [status] = useResource(load)
  const { busy, error, run } = useAction()
  const [queued, setQueued] = useState(false)
  const requestKey = useRef<string | undefined>(undefined)
  if (status.kind !== 'ready' || !status.value.pending) return null
  return <>
    <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
      setQueued(false)
      await client.resendPlatformOwnerInvitation(id, requestKey.current ??= crypto.randomUUID())
      requestKey.current = undefined
      setQueued(true)
    })}>{t('platform.ownerResend')}</Button>
    {queued && <p role="status">{t('platform.ownerQueued')}</p>}
    <RequestError error={error} />
  </>
}

export default function Tenants() {
  const client = useApi()
  const { t } = useMessages()
  const [selection, select] = useState<'new' | PlatformTenant | null>(null)
  const [generation, refresh] = useState(0)
  const load = useMemo(() => async (cursor?: string | null, signal = new AbortController().signal) => {
    const [page, plans] = await Promise.all([client.platformTenants(cursor, signal), collectPages(client.platformPlans, signal)])
    const names = new Map(plans.map(plan => [plan.id, plan.name]))
    return { ...page, items: page.items.map(tenant => ({ ...tenant, planName: names.get(tenant.planId) ?? tenant.planId })) }
  }, [client])
  const complete = () => { select(null); refresh(previous => previous + 1) }
  return <>
    <PagedTable key={generation} title={t('navigation.platform')} empty={t('platform.empty')} load={load}
      action={<Button onClick={() => select('new')}>{t('platform.newTenant')}</Button>} columns={[
        { id: 'name', header: t('platform.name'), rowHeader: true, cell: tenant => tenant.name },
        { id: 'slug', header: t('platform.slug'), cell: tenant => tenant.slug },
        { id: 'plan', header: t('tenant.plan'), cell: tenant => tenant.planName },
        { id: 'status', header: t('platform.status'), stack: 'end', cell: tenant => <Badge tone={tenant.status === 'active' ? 'success' : 'neutral'}>
          {t(`platform.${tenant.status}`)}</Badge> },
        { id: 'action', header: t('settings.action'), stack: 'end', cell: tenant => tenant.status !== 'deleted' && <Button variant="secondary"
          aria-label={`${t('settings.edit')} ${tenant.name}`} onClick={() => select(tenant)}>{t('settings.edit')}</Button> },
      ]} />
    {selection && <SettingsDialog title={selection === 'new' ? t('platform.newTenant') : selection.name} close={() => select(null)}>
      {selection === 'new' ? <TenantForm complete={complete} /> : <RecordDetails id={selection.id} load={client.platformTenant}>
        {record => <>
          <TenantForm record={record} complete={complete} />
          {record.value.status === 'active' && <OwnerInvitation id={record.value.id} />}
        </>}
      </RecordDetails>}
    </SettingsDialog>}
  </>
}
