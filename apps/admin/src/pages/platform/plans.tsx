import { v } from '@oxog/vld'
import { Button, Field, Switch } from '@wrongform/ui'
import type { PlatformPlan, Revision } from '@wrongform/sdk'
import { useState } from 'react'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import { RecordDetails, SettingsDialog, SettingsForm, TextField } from '../settings/settings-form.js'

const limitFields = [
  ['forms', 'platform.forms'], ['members', 'platform.members'], ['submissionsPerMonth', 'platform.submissions'],
  ['storageBytes', 'platform.storage'], ['aiTokensPerMonth', 'platform.aiTokens'], ['customDomains', 'platform.domains'],
] as const satisfies ReadonlyArray<readonly [keyof PlatformPlan['limits'], Message]>

const limitValue = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable()
const parseLimit = (value: string) => value === '' ? null : Number(value)
const limitInput = v.string().trim().refine(value => limitValue.safeParse(parseLimit(value)).success, 'Invalid plan limit.')
  .transform(parseLimit)
const planForm = v.strictObject({
  id: v.string().trim().regex(/^[a-z0-9][a-z0-9_-]{1,47}$/u),
  name: v.string().trim().min(1).max(160),
  forms: limitInput, members: limitInput, submissionsPerMonth: limitInput, storageBytes: limitInput,
  aiTokensPerMonth: limitInput, customDomains: limitInput, byokUnlimited: v.boolean(),
})

function PlanForm({ record, complete }: { readonly record?: Revision<PlatformPlan>; readonly complete: () => void }) {
  const client = useApi()
  const { t } = useMessages()
  const plan = record?.value
  const initialLimits = Object.fromEntries(limitFields.map(([key]) => [key, plan?.limits[key]?.toString() ?? '']))
  return <SettingsForm initial={{ ...initialLimits, id: plan?.id ?? '', name: plan?.name ?? '', byokUnlimited: plan?.limits.byokUnlimited ?? false }} schema={planForm}
    save={async ({ id, name, byokUnlimited, ...limits }, requestKey) => {
      if (record) {
        const changed = {
          ...Object.fromEntries(limitFields.filter(([key]) => limits[key] !== record.value.limits[key]).map(([key]) => [key, limits[key]])),
          ...(byokUnlimited !== (record.value.limits.byokUnlimited ?? false) && { byokUnlimited }),
        }
        await client.updatePlatformPlan(record.value.id, { name, ...(Object.keys(changed).length > 0 && { limits: changed }) }, record.etag)
      } else {
        await client.createPlatformPlan({ id, name, limits: { ...limits, ...(byokUnlimited && { byokUnlimited }) } }, requestKey)
      }
      complete()
    }}>
    {form => <>
      <TextField form={form} name="id" label={t('platform.planId')} maxLength={48} readOnly={!!plan} required />
      <TextField form={form} name="name" label={t('settings.name')} maxLength={160} required />
      <p>{t('platform.limitHelp')}</p>
      {limitFields.map(([key, label]) => <TextField key={key} form={form} name={key} label={t(label)}
        type="number" min={0} step={1} max={Number.MAX_SAFE_INTEGER} />)}
      <Field label={t('platform.byokUnlimited')} description={t('platform.byokUnlimitedHelp')}>
        {control => <Switch {...control} defaultChecked={plan?.limits.byokUnlimited ?? false}
          onCheckedChange={value => form.setValue('byokUnlimited', value)} />}
      </Field>
    </>}
  </SettingsForm>
}

export default function Plans() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const [selection, select] = useState<'new' | PlatformPlan | null>(null)
  const [generation, refresh] = useState(0)
  const complete = () => { select(null); refresh(previous => previous + 1) }
  const formatLimit = (limit: number | null) => limit === null ? t('app.unlimited') : formatNumber(limit)
  return <>
    <PagedTable key={generation} title={t('navigation.platformPlans')} empty={t('platform.noPlans')} load={client.platformPlans}
      action={<Button onClick={() => select('new')}>{t('platform.newPlan')}</Button>} columns={[
        { id: 'name', header: t('settings.name'), rowHeader: true, cell: plan => plan.name },
        { id: 'id', header: t('platform.planId'), cell: plan => <code>{plan.id}</code> },
        { id: 'members', header: t('platform.members'), cell: plan => formatLimit(plan.limits.members) },
        { id: 'forms', header: t('platform.forms'), cell: plan => formatLimit(plan.limits.forms) },
        { id: 'action', header: t('settings.action'), stack: 'end', cell: plan => <Button variant="secondary"
          aria-label={`${t('settings.edit')} ${plan.name}`} onClick={() => select(plan)}>{t('settings.edit')}</Button> },
      ]} />
    {selection && <SettingsDialog title={selection === 'new' ? t('platform.newPlan') : selection.name} close={() => select(null)}>
      {selection === 'new' ? <PlanForm complete={complete} /> : <RecordDetails id={selection.id} load={client.platformPlan}>
        {record => <PlanForm record={record} complete={complete} />}
      </RecordDetails>}
    </SettingsDialog>}
  </>
}
