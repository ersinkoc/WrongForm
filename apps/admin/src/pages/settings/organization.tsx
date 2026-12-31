import { v } from '@oxog/vld'
import { Button, Card, Combobox, Field, Input, Switch } from '@wrongform/ui'
import type { Revision, TenantDetails } from '@wrongform/sdk'
import { useCallback, useMemo, useState } from 'react'
import { RequestError, useApi, useResource, useTenantPermissions } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { Link, organizationSectionPath, organizationSections, useRoute } from '../../router.js'
import type { OrganizationSection } from '../../router.js'
import styles from '../../app.module.css'
import { SettingsForm, TextField } from './settings-form.js'
import management from './settings.module.css'
import { PageHeading } from '../../page-heading.js'
import { OidcSettings } from './oidc-settings.js'
import { SamlSettings } from './saml-settings.js'
import { SsoPolicySettings } from './sso-policy-settings.js'
import { MfaPolicySettings } from './mfa-policy-settings.js'
import { SessionPolicySettings } from './session-policy-settings.js'
import { ResponseEncryptionSettings } from './response-encryption-settings.js'
import { RetentionPolicySettings } from './retention-policy-settings.js'
import { NetworkSettings } from './network-settings.js'
import { ScimSettings } from './scim-settings.js'

const color = v.string().trim().regex(/^(?:#[0-9a-f]{3}|#[0-9a-f]{6})?$/iu).transform(value => value.toLowerCase() || null)
const settings = v.strictObject({ name: v.string().trim().min(1).max(160), locale: v.string().trim().min(2).max(64),
  timezone: v.string().trim().min(1).max(128).refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
  }, 'Invalid time zone.'), primary: color, primaryContrast: color, pdfa: v.boolean() })

const storageUnits = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte'] as const
function formatStorage(bytes: string | number, locale: string) {
  const value = Number(bytes)
  const scale = Math.min(storageUnits.length - 1, Math.floor(Math.log10(Math.max(1, value)) / 3))
  return new Intl.NumberFormat(locale, { style: 'unit', unit: storageUnits[scale] ?? 'byte', maximumFractionDigits: 1 }).format(value / 1_000 ** scale)
    .replaceAll(' ', '\u00a0')
}

const languages = ['en', 'tr', 'ar', 'az', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fa', 'fi', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ka', 'kk',
  'ko', 'lt', 'lv', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'uk', 'vi', 'zh-Hans', 'zh-Hant']

function languageLabel(code: string, locale: string) {
  try { return `${new Intl.DisplayNames(locale, { type: 'language' }).of(code) ?? code} (${code})` } catch { return code }
}

// A stored value stays selectable when this browser does not list it.
function withCurrent(values: readonly string[], current: string) {
  return values.includes(current) ? values : [current, ...values]
}

function BrandColor({ label, fallback, initial, onChange }: {
  readonly label: string; readonly fallback: string; readonly initial: string; readonly onChange: (value: string) => void
}) {
  const { t } = useMessages()
  const [value, setValue] = useState(initial)
  const hex = value.trim()
  const swatch = /^#[0-9a-f]{6}$/iu.test(hex) ? hex : /^#[0-9a-f]{3}$/iu.test(hex) ? hex.replace(/[0-9a-f]/giu, '$&$&') : fallback
  function change(next: string) { setValue(next); onChange(next) }
  return <Field label={label}>{control => <div className="flex min-w-0 items-center gap-2">
    <input type="color" aria-label={t('themes.pickColor', { label })} value={swatch.toLowerCase()} className={management.swatch}
      onChange={event => change(event.currentTarget.value)} />
    <Input {...control} aria-label={label} autoCapitalize="none" spellCheck={false} maxLength={7} className="min-w-0" value={value} placeholder={fallback}
      onChange={event => change(event.currentTarget.value)} />
  </div>}</Field>
}

function EditOrganization({ record, onSaved, reload }: {
  readonly record: Revision<TenantDetails>
  readonly onSaved: (updated: Revision<TenantDetails>) => void
  readonly reload: () => void
}) {
  const { t, locale: panel } = useMessages()
  const client = useApi()
  const { value: tenant, etag } = record
  const { locale: language, timezone: zone } = tenant.settings
  const languageOptions = useMemo(() => withCurrent(languages, language).map(value => ({ value, label: languageLabel(value, panel) }))
    .sort((left, right) => left.label.localeCompare(right.label, panel)), [language, panel])
  const zoneOptions = useMemo(() => withCurrent([...new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])], zone)
    .map(value => ({ value, label: value })), [zone])
  return <Card className={management.settingsCard}>
    <SettingsForm reload={reload} initial={{ name: tenant.name, locale: tenant.settings.locale, timezone: tenant.settings.timezone,
      primary: tenant.settings.branding.primary ?? '', primaryContrast: tenant.settings.branding.primaryContrast ?? '', pdfa: tenant.settings.pdfa ?? false }}
      schema={settings} save={async ({ name, locale, timezone, primary, primaryContrast, pdfa }) => {
        onSaved(await client.updateTenant({ name, settings: { locale, timezone, pdfa, branding: { primary, primaryContrast } } }, etag))
      }}>
      {form => <>
        <TextField form={form} name="name" label={t('settings.name')} maxLength={160} required />
        <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('tenant.locale')} required>{control => <Combobox {...control} options={languageOptions} defaultValue={language} locale={panel}
          listLabel={t('tenant.languages')} emptyMessage={t('tenant.noLanguage')} onValueChange={value => form.setValue('locale', value)} />}</Field>
        <Field label={t('tenant.timezone')} required>{control => <Combobox {...control} options={zoneOptions} defaultValue={zone} locale="en"
          listLabel={t('builder.timeZoneList')} emptyMessage={t('builder.timeZoneEmpty')} onValueChange={value => form.setValue('timezone', value)} />}</Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
        <BrandColor label={t('tenant.primary')} fallback="#1e40af" initial={tenant.settings.branding.primary ?? ''}
          onChange={value => form.setValue('primary', value)} />
        <BrandColor label={t('tenant.primaryContrast')} fallback="#ffffff" initial={tenant.settings.branding.primaryContrast ?? ''}
          onChange={value => form.setValue('primaryContrast', value)} />
        </div>
        <Field label={t('tenant.pdfa')} description={t('tenant.pdfaHelp')} className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">
          {control => <Switch {...control} defaultChecked={tenant.settings.pdfa ?? false} onCheckedChange={pdfa => form.setValue('pdfa', pdfa)} />}
        </Field>
      </>}
    </SettingsForm>
  </Card>
}

const sectionLabels = { general: 'tenant.generalTab', 'sign-in': 'tenant.signInTab', security: 'tenant.securityTab', data: 'tenant.dataTab' } as const

function SectionTabs({ current }: { readonly current: OrganizationSection }) {
  const { t } = useMessages()
  return <nav className={styles.formTabs} aria-label={t('tenant.sections')}>
    {organizationSections.map(section => <Link key={section} href={organizationSectionPath(section)}
      aria-current={section === current ? 'page' : undefined}>{t(sectionLabels[section])}</Link>)}
  </nav>
}

export default function Organization() {
  const client = useApi()
  const { t, formatNumber, locale } = useMessages()
  const editable = useTenantPermissions().includes('tenant:manage')
  const load = useCallback((signal: AbortSignal) => Promise.all([client.tenantRevision(signal), client.usage(signal)]), [client])
  const [data, retry] = useResource(load)
  const requested = useRoute().searchParams.get('section')
  const section = editable ? organizationSections.find(name => name === requested) ?? 'general' : 'general'
  // Opened sections stay mounted, so changing tabs does not discard an unsaved edit.
  const [opened, setOpened] = useState<readonly OrganizationSection[]>([section])
  if (!opened.includes(section)) setOpened([...opened, section])
  const [saved, setSaved] = useState<Revision<TenantDetails> | null>(null)
  if (data.kind === 'loading') return <><PageHeading>{t('navigation.general')}</PageHeading><p role="status">{t('app.loading')}</p></>
  if (data.kind === 'error') return <><PageHeading>{t('navigation.general')}</PageHeading><RequestError error={data.error} />
    <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>
  const [current, { planName, usage, limits, storage }] = data.value
  const record = saved ?? current
  const tenant = record.value
  const formCount = usage.forms
  const formLimit = limits.forms
  const responseCount = usage.submissionsPerMonth
  const responseLimit = limits.submissionsPerMonth
  return <>
    <PageHeading view={t('navigation.general')}>{tenant.name}</PageHeading>
    {editable && <SectionTabs current={section} />}
    {opened.includes('general') && <section className={management.section} hidden={section !== 'general'} aria-label={t('tenant.generalTab')}>
    <div className={styles.stats}>
      <Card><dl><dt>{t('tenant.plan')}</dt><dd>{planName ?? tenant.planId}</dd></dl></Card>
      <Card><dl><dt>{t('tenant.members')}</dt><dd>{limits.members === null
        ? t('tenant.membersUnlimited', { used: formatNumber(usage.members) })
        : t('tenant.membersOfLimit', { used: formatNumber(usage.members), limit: formatNumber(limits.members) })}</dd></dl></Card>
      {typeof formCount === 'number' && formLimit !== undefined && <Card><dl>
        <dt>{t('tenant.formsInUse')}</dt>
        <dd>{formLimit === null
          ? t('tenant.formsUnlimited', { used: formatNumber(formCount) })
          : t('tenant.formsOfLimit', { used: formatNumber(formCount), limit: formatNumber(formLimit) })}</dd>
      </dl></Card>}
      {typeof responseCount === 'number' && responseLimit !== undefined && <Card><dl>
        <dt>{t('tenant.monthlyResponses')}</dt>
        <dd>{responseLimit === null
          ? t('tenant.monthlyResponsesUnlimited', { used: formatNumber(responseCount) })
          : t('tenant.monthlyResponsesOfLimit', { used: formatNumber(responseCount), limit: formatNumber(responseLimit) })}
          <small className="block text-xs font-medium text-(--wf-color-muted)">{t('tenant.monthlyResponsesPeriod')}</small>
        </dd>
      </dl></Card>}
      {storage && limits.storageBytes !== undefined && <Card><dl>
        <dt>{t('tenant.storage')}</dt>
        <dd>{limits.storageBytes === null
          ? t('tenant.storageUnlimited', { retained: formatStorage(storage.retainedBytes, locale) })
          : t('tenant.storageOfLimit', { retained: formatStorage(storage.retainedBytes, locale), limit: formatStorage(limits.storageBytes, locale) })}
          {Number(storage.reservedBytes) > 0 && <small className="block text-xs font-medium text-(--wf-color-muted)">{t('tenant.storageReserved', { reserved: formatStorage(storage.reservedBytes, locale) })}</small>}
        </dd>
      </dl></Card>}
    </div>
    {editable ? <>
      <EditOrganization key={record.etag} record={record} onSaved={setSaved} reload={() => { setSaved(null); retry() }} />
      {saved && <p role="status">{t('settings.saved')}</p>}
    </> : <Card>
      <dl className={styles.details}>
        <div><dt>{t('tenant.locale')}</dt><dd>{languageLabel(tenant.settings.locale, locale)}</dd></div>
        <div><dt>{t('tenant.timezone')}</dt><dd>{tenant.settings.timezone}</dd></div>
        <div><dt>{t('tenant.pdfa')}</dt><dd>{t(tenant.settings.pdfa ? 'tenant.pdfaEnabled' : 'tenant.pdfaDisabled')}</dd></div>
      </dl>
    </Card>}
    </section>}
    {opened.includes('sign-in') && <section className={management.section} hidden={section !== 'sign-in'} aria-label={t('tenant.signInTab')}>
      <OidcSettings tenant={tenant.slug} />
      <SamlSettings />
      <SsoPolicySettings key={'sso-policy:' + tenant.id} tenant={tenant.slug} />
      <ScimSettings key={'scim:' + tenant.id} />
    </section>}
    {opened.includes('security') && <section className={management.section} hidden={section !== 'security'} aria-label={t('tenant.securityTab')}>
      <MfaPolicySettings key={'mfa-policy:' + tenant.id} organization={{ tenantId: tenant.id, tenantSlug: tenant.slug }} />
      <SessionPolicySettings key={'session-policy:' + tenant.id} />
      <NetworkSettings key={'network:' + tenant.id} />
    </section>}
    {opened.includes('data') && <section className={management.section} hidden={section !== 'data'} aria-label={t('tenant.dataTab')}>
      <ResponseEncryptionSettings key={'response-encryption:' + tenant.id} />
      <RetentionPolicySettings key={'retention:' + tenant.id} />
    </section>}
  </>
}
