import type { AccountProfile } from '@wrongform/sdk'
import { BuildingIcon, Button, Card, ChevronEndIcon, EmptyState, FileIcon, LayersIcon, MailIcon, PulseIcon, Skeleton, UsersIcon } from '@wrongform/ui'
import type { IconProps } from '@wrongform/ui'
import { useCallback } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { RequestError, useApi, useResource, useWorkspacePermission } from '../api.js'
import app from '../app.module.css'
import type { NavigationPage } from '../app-shell.js'
import { useMessages } from '../i18n.js'
import type { Message } from '../i18n.js'
import { PageHeading } from '../page-heading.js'
import { formDetailsPath, formInboxPath, formsPath, Link, platformHomePath } from '../router.js'
import { FormStatusBadge } from './forms/status.js'
import styles from './overview.module.css'

function Metric({ label, value, detail, share, icon: Icon }: {
  readonly label: string
  readonly value: string
  readonly detail?: string
  /** Used part of a limit, from 0 to 1. */
  readonly share?: number | undefined
  readonly icon: ComponentType<IconProps>
}) {
  return <Card className={styles.metric}>
    <dl><dt><Icon width={16} height={16} />{label}</dt><dd>{value}</dd></dl>
    {share !== undefined && <span className={styles.meter} data-high={share >= .9} aria-hidden="true">
      <span style={{ inlineSize: `${Math.min(100, Math.max(0, share * 100))}%` }} />
    </span>}
    {detail && <span className={styles.muted}>{detail}</span>}
  </Card>
}

function LoadingMetrics() {
  const { t } = useMessages()
  return <div className={styles.metrics} role="status" aria-label={t('app.loading')}>
    {[0, 1, 2].map(key => <Card key={key} className={styles.metric}><Skeleton className={styles.placeholder} /></Card>)}
  </div>
}

function MetricsError({ error, retry }: { readonly error: unknown; readonly retry: () => void }) {
  const { t } = useMessages()
  return <Card className={styles.panel}><RequestError error={error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></Card>
}

function PlatformMetrics() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const load = useCallback((signal: AbortSignal) => Promise.all([
    client.platformTenants(null, signal), client.platformPlans(null, signal), client.platformHealth(signal),
  ]), [client])
  const [data, retry] = useResource(load)
  if (data.kind === 'loading') return <LoadingMetrics />
  if (data.kind === 'error') return <MetricsError error={data.error} retry={retry} />
  const [tenants, plans, health] = data.value
  return <div className={styles.metrics}>
    <Metric label={t('navigation.platform')} value={formatNumber(tenants.items.length) + (tenants.nextCursor ? '+' : '')} icon={BuildingIcon} />
    <Metric label={t('navigation.platformPlans')} value={formatNumber(plans.items.length) + (plans.nextCursor ? '+' : '')} icon={LayersIcon} />
    <Metric label={t('home.platformHealth')} value={t(health.status === 'ready' ? 'home.healthy' : 'home.needsAttention')} icon={PulseIcon} />
  </div>
}

function OrganizationMetrics() {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const load = useCallback((signal: AbortSignal) => Promise.all([client.tenant(signal), client.usage(signal)]), [client])
  const [data, retry] = useResource(load)
  if (data.kind === 'loading') return <LoadingMetrics />
  if (data.kind === 'error') return <MetricsError error={data.error} retry={retry} />
  const [tenant, { planName, usage, limits }] = data.value
  const measure = (label: Message, icon: ComponentType<IconProps>, used: number | null | undefined, limit: number | null | undefined) =>
    typeof used === 'number' && limit !== undefined && <Metric label={t(label)} value={formatNumber(used)} icon={icon}
      detail={t('home.usageLimit', { limit: limit === null ? t('app.unlimited') : formatNumber(limit) })}
      share={limit ? used / limit : undefined} />
  return <div className={styles.metrics}>
    {measure('tenant.monthlyResponses', MailIcon, usage.submissionsPerMonth, limits.submissionsPerMonth)}
    {measure('tenant.formsInUse', FileIcon, usage.forms, limits.forms)}
    {measure('tenant.members', UsersIcon, usage.members, limits.members)}
    <Metric label={t('tenant.plan')} value={planName ?? tenant.planId} icon={LayersIcon} />
  </div>
}

function RecentForms() {
  const client = useApi()
  const { t, locale } = useMessages()
  const canRead = useWorkspacePermission('forms:read')
  const canReadResponses = useWorkspacePermission('submissions:read')
  const load = useCallback(async (signal: AbortSignal) => canRead ? (await client.forms(null, signal)).items : [], [client, canRead])
  const [data, retry] = useResource(load)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  if (!canRead) return null
  return <Card className={styles.panel}>
    <PanelHeading title={t('navigation.forms')} action={<Link href={formsPath}>{t('home.allForms')}</Link>} />
    {data.kind === 'loading' && <div role="status" aria-label={t('app.loading')}><Skeleton className={styles.placeholder} /></div>}
    {data.kind === 'error' && <><RequestError error={data.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
    {data.kind === 'ready' && (data.value.length ? <ul className={styles.rows}>{data.value
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, 6).map(form => <li key={form.id}>
        <span className={styles.symbol}><FileIcon width={17} height={17} /></span>
        <span className={styles.rowText}>
          <Link href={formDetailsPath(form.id)}>{form.title}</Link>
          <time dateTime={form.updatedAt}>{t('home.formUpdated', { date: date.format(new Date(form.updatedAt)) })}</time>
        </span>
        <FormStatusBadge status={form.status} />
        {canReadResponses && <Link className={styles.rowLink} href={formInboxPath(form.id)}
          aria-label={t('home.formResponses', { title: form.title })}>{t('inbox.title')}<ChevronEndIcon width={14} height={14} /></Link>}
      </li>)}</ul> : <EmptyState title={t('forms.empty')} />)}
  </Card>
}

function PanelHeading({ title, action }: { readonly title: string; readonly action?: ReactNode }) {
  return <header className={styles.panelHeading}><h2>{title}</h2>{action}</header>
}

/** Pages that a new organization usually sets up first. */
const shortcutPaths = ['/admin/settings/members', '/admin/settings/workspaces', '/admin/settings/themes', '/admin/settings/notifications', '/admin/settings/general']

export function Overview({ profile, pages, platform }: {
  readonly profile: AccountProfile
  readonly pages: readonly NavigationPage[]
  readonly platform: boolean
}) {
  const { t } = useMessages()
  const membership = platform ? undefined : profile.memberships.find(member => member.tenantId === profile.activeTenantId)
  const canReadOrganization = pages.some(page => page.path === '/admin/settings/general')
  const canReadForms = pages.some(page => page.path === formsPath)
  const shortcuts = platform ? pages.filter(page => page.path !== platformHomePath && page.group === 'platform').slice(0, 6)
    : shortcutPaths.flatMap(path => pages.filter(page => page.path === path))
  const title = membership?.tenantName ?? t(platform ? 'home.platformTitle' : 'home.accountTitle')
  return <div className={styles.overview}>
    <header className={styles.lead}>
      <div>
        <PageHeading>{t('navigation.home')}</PageHeading>
        <h2>{title}</h2>
        {!membership && !platform && <p>{t('home.noMemberships')}</p>}
      </div>
      {canReadForms ? <Link href={formsPath} className={`${app.primaryLink} ${app.linkButton}`}>{t('forms.openLibrary')}</Link>
        : membership && canReadOrganization && <Link href="/admin/settings/general" className={app.linkButton}>{t('home.openSettings')}</Link>}
      {platform && <Link href="/admin/platform/tenants" className={`${app.primaryLink} ${app.linkButton}`}>{t('home.manageOrganizations')}</Link>}
    </header>
    {platform && <PlatformMetrics />}
    {membership && canReadOrganization && <OrganizationMetrics />}
    <div className={styles.columns}>
      {membership && canReadForms && <RecentForms />}
      {shortcuts.length > 0 && <Card className={styles.panel}>
        <PanelHeading title={t('home.quickAccess')} />
        <ul className={styles.shortcuts}>{shortcuts.map(({ path, label, displayLabel, icon: Icon }) => <li key={path}>
          <Link href={path}><Icon width={17} height={17} /><span>{displayLabel ?? t(label)}</span><ChevronEndIcon width={15} height={15} /></Link>
        </li>)}</ul>
      </Card>}
    </div>
  </div>
}
