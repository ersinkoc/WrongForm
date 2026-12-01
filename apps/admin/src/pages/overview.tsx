import type { AccountProfile } from '@wrongform/sdk'
import { BuildingIcon, Button, Card, ChevronEndIcon, FolderIcon, LayersIcon, PulseIcon, ShieldIcon, Skeleton, UsersIcon } from '@wrongform/ui'
import type { IconProps } from '@wrongform/ui'
import { useCallback } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { RequestError, useAction, useApi, useResource } from '../api.js'
import type { NavigationPage } from '../app-shell.js'
import { useMessages } from '../i18n.js'
import { PageHeading } from '../page-heading.js'
import { Link } from '../router.js'
import styles from './overview.module.css'

function Metric({ label, value, detail, icon: Icon }: {
  readonly label: string
  readonly value: string
  readonly detail?: string
  readonly icon: ComponentType<IconProps>
}) {
  return <Card className={styles.metric}>
    <span className={styles.symbol}><Icon width={18} height={18} /></span>
    <dl><dt>{label}</dt><dd>{value}</dd></dl>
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

function OrganizationMetrics({ workspaces }: { readonly workspaces: boolean }) {
  const client = useApi()
  const { t, formatNumber } = useMessages()
  const load = useCallback((signal: AbortSignal) => Promise.all([
    client.tenant(signal), client.usage(signal), workspaces ? client.workspaces(null, signal) : null,
  ]), [client, workspaces])
  const [data, retry] = useResource(load)
  if (data.kind === 'loading') return <LoadingMetrics />
  if (data.kind === 'error') return <MetricsError error={data.error} retry={retry} />
  const [tenant, { usage, limits }, areas] = data.value
  return <>
    <div className={styles.metrics}>
      <Metric label={t('tenant.plan')} value={tenant.planId} icon={LayersIcon} />
      <Metric label={t('tenant.members')} value={formatNumber(usage.members)}
        detail={t('home.usageLimit', { limit: limits.members === null ? t('app.unlimited') : formatNumber(limits.members) })} icon={UsersIcon} />
      {areas && <Metric label={t('navigation.workspaces')} value={formatNumber(areas.items.length) + (areas.nextCursor ? '+' : '')} icon={FolderIcon} />}
    </div>
    {areas && areas.items.length > 0 && <Card className={styles.panel}>
      <PanelHeading title={t('navigation.workspaces')} action={<Link href="/admin/settings/workspaces">{t('home.seeWorkspaces')}</Link>} />
      <ul className={styles.workspaceGrid}>{areas.items.slice(0, 6).map(area => <li key={area.id}>
        <FolderIcon width={16} height={16} /><span>{area.name}</span>
      </li>)}</ul>
    </Card>}
  </>
}

function PanelHeading({ title, action }: { readonly title: string; readonly action?: ReactNode }) {
  return <header className={styles.panelHeading}><h2>{title}</h2>{action}</header>
}

export function Overview({ profile, pages }: { readonly profile: AccountProfile; readonly pages: readonly NavigationPage[] }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const membership = profile.memberships.find(member => member.tenantId === profile.activeTenantId)
  const isPlatform = profile.user.isPlatformAdmin && !membership
  const canReadOrganization = pages.some(page => page.path === '/admin/settings/general')
  const shortcuts = pages.filter(page => page.group === (membership ? 'organization' : 'platform')).slice(0, 4)
  const heroTitle = membership?.tenantName ?? t(isPlatform ? 'home.platformTitle' : 'home.accountTitle')
  const heroContext = t(membership ? 'home.activeOrganization' : isPlatform ? 'navigation.platformGroup' : 'navigation.accountGroup')
  return <div className={styles.overview}>
    <PageHeading>{t('navigation.home')}</PageHeading>
    <section className={styles.hero} aria-label={heroContext}>
      <div className={styles.heroCopy}>
        <span className={styles.heroLabel}>{membership ? <BuildingIcon width={16} height={16} /> : <ShieldIcon width={16} height={16} />}{heroContext}</span>
        <h2>{heroTitle}</h2>
        <p>{membership ? t('home.organizationDescription') : t(isPlatform ? 'home.platformDescription' : profile.memberships.length ? 'home.noTenant' : 'home.noMemberships')}</p>
        {membership && canReadOrganization && <Link href="/admin/settings/general" className={styles.heroLink}>{t('home.openSettings')}<ChevronEndIcon width={16} height={16} /></Link>}
        {isPlatform && <Link href="/admin/platform/tenants" className={styles.heroLink}>{t('home.manageOrganizations')}<ChevronEndIcon width={16} height={16} /></Link>}
      </div>
    </section>
    {isPlatform && <PlatformMetrics />}
    {membership && canReadOrganization && <OrganizationMetrics workspaces={pages.some(page => page.path === '/admin/settings/workspaces')} />}
    <div className={styles.panels}>
      <Card className={styles.panel}>
        <PanelHeading title={t('home.organizations')} />
        {profile.memberships.length === 0 && <p className={styles.muted}>{t('home.noMemberships')}</p>}
        <ul className={styles.rows}>
          {profile.memberships.map(item => <li key={item.tenantId}>
            <span className={styles.symbol}><BuildingIcon width={17} height={17} /></span>
            <span className={styles.rowText}><strong>{item.tenantName}</strong><small>{item.tenantSlug}</small></span>
            {item.tenantId === profile.activeTenantId ? <span className={styles.active}>{t('home.active')}</span> :
              <Button variant="ghost" disabled={busy} aria-label={t('home.openOrganization', { name: item.tenantName })}
                onClick={() => void run(async () => { await client.selectTenant(item.tenantId); window.location.reload() })}>
                {t('home.open')}<ChevronEndIcon width={16} height={16} />
              </Button>}
          </li>)}
        </ul>
        <RequestError error={error} />
      </Card>
      {shortcuts.length > 0 && <Card className={styles.panel}>
        <PanelHeading title={t('home.quickAccess')} />
        <ul className={styles.shortcuts}>{shortcuts.map(({ path, label, icon: Icon }) => <li key={path}>
          <Link href={path}><Icon width={17} height={17} /><span>{t(label)}</span><ChevronEndIcon width={15} height={15} /></Link>
        </li>)}</ul>
      </Card>}
    </div>
  </div>
}
