import { I18nProvider } from '@oxog/i18n-react'
import { resolveText } from '@wrongform/plugin-sdk/client'
import { WrongformApiError } from '@wrongform/sdk'
import type { AccountProfile } from '@wrongform/sdk'
import { BuildingIcon, Button, CheckIcon, FileIcon, FolderIcon, GridIcon, LayersIcon, MailIcon, PulseIcon, setStyleNonce, ShieldIcon, Skeleton, UsersIcon } from '@wrongform/ui'
import { lazy, StrictMode, Suspense, useCallback, useEffect, useEffectEvent, useState } from 'react'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import './tailwind.css'
import { watchAdminSession } from './admin-session.js'
import { ApiProvider, hasPermission, RequestError, TenantScope, useApi, useResource } from './api.js'
import { AppShell, FullscreenFrame, PublicFrame } from './app-shell.js'
import type { NavigationPage } from './app-shell.js'
import { ChartIcon, CodeIcon, CoinsIcon, DatabaseIcon, GaugeIcon, GlobeIcon, HistoryIcon, KeyIcon, LockIcon, PaletteIcon, PuzzleIcon, SparkleIcon, WebhookIcon } from './icons.js'
import { createAdminI18n, languageOf, storedLanguage, useMessages } from './i18n.js'
import { accountSecurityPath, afterLogin, datasetsPath, domainsPath, formAnalyticsPattern, formBuilderPattern, formBuilderPreviewPattern, formDetailsPattern, formDocumentsPattern, formInboxPattern, formResponseEditPattern, formsPath, formWorkflowsPattern, homePath, Link, localSignInDestination, loginPath, matchPath, myTasksPath, navigate, organizationSignInMode, organizationSlug, platformHomePath, scriptsPath, setupPath, themesPath, useRoute, webhooksPath, workAccountTenant } from './router.js'
import { dashboardDetailPattern, dashboardsPath, platformSessionsPath, setupEntryPath } from './router.js'
import { PageHeading } from './page-heading.js'
import { EditorLoading } from './pages/forms/editor-loading.js'
import { EditorBoundary, editorStep } from './pages/forms/editor-recovery.js'
import { WorkspaceEntry } from './pages/auth/workspace-entry.js'
import { Overview } from './pages/overview.js'
import styles from './app.module.css'

const InstallationHome = lazy(() => import('./pages/auth/installation-home.js'))
const Login = lazy(() => import('./pages/auth/login.js'))
const FormList = lazy(() => import('./pages/forms/list.js'))
const FormAnalytics = lazy(() => import('./pages/forms/analytics/index.js'))
const Dashboards = lazy(() => import('./pages/dashboards/index.js'))
const FormDetails = lazy(() => import('./pages/forms/details.js'))
const FormWorkflows = lazy(() => import('./pages/forms/workflows/index.js'))
const FormDocuments = lazy(() => import('./pages/forms/documents/designer.js'))
const MyTasks = lazy(() => import('./pages/inbox/my-tasks.js'))
const FormInbox = lazy(() => import('./pages/inbox/list.js'))
const FormResponseEdit = lazy(() => import('./pages/inbox/response-editor.js'))
const FormBuilder = lazy(() => editorStep('files', () => import('./pages/forms/builder.js')))
const FormBuilderPreview = lazy(() => editorStep('files', () => import('./pages/forms/builder-preview.js')))
const Setup = lazy(() => import('./pages/setup/setup.js'))
const Invitation = lazy(() => import('./pages/auth/invitation.js'))
const Security = lazy(() => import('./pages/auth/totp.js'))
const Organization = lazy(() => import('./pages/settings/organization.js'))
const OrganizationAi = lazy(() => import('./pages/settings/ai.js'))
const OrganizationAiUsage = lazy(() => import('./pages/settings/ai/usage.js'))
const PlatformAiUsage = lazy(() => import('./pages/platform/ai-usage.js'))
const Webhooks = lazy(() => import('./pages/settings/webhooks/index.js'))
const Notifications = lazy(() => import('./pages/settings/notifications.js'))
const Themes = lazy(() => import('./pages/settings/themes/index.js'))
const Domains = lazy(() => import('./pages/settings/domains/index.js'))
const Datasets = lazy(() => import('./pages/settings/datasets/index.js'))
const Scripts = lazy(() => import('./pages/settings/scripts/index.js'))
const ExtensionPage = lazy(() => import('./pages/settings/extension-page.js'))
const Plugins = lazy(() => import('./pages/settings/plugins.js'))
const Audit = lazy(() => import('./pages/settings/audit.js'))
const Privacy = lazy(() => import('./pages/settings/privacy/index.js'))
const Members = lazy(() => import('./pages/settings/members.js'))
const Roles = lazy(() => import('./pages/settings/roles.js'))
const Workspaces = lazy(() => import('./pages/settings/workspaces.js'))
const ApiKeys = lazy(() => import('./pages/settings/api-keys.js'))
const PlatformTenants = lazy(() => import('./pages/platform/tenants.js'))
const PlatformPlans = lazy(() => import('./pages/platform/plans.js'))
const PlatformPrices = lazy(() => import('./pages/platform/prices.js'))
const PlatformPlugins = lazy(() => import('./pages/platform/plugins.js'))
const PlatformJobs = lazy(() => import('./pages/platform/jobs.js'))
const PlatformSessions = lazy(() => import('./pages/platform/sessions.js'))

interface ProtectedPage extends NavigationPage {
  readonly component?: ComponentType
  readonly permission?: string | readonly string[]
  readonly allowWorkspace?: boolean
  readonly navigation?: false
  readonly fullscreen?: true
}

const pages: readonly ProtectedPage[] = [
  { path: homePath, label: 'navigation.home', icon: GridIcon },
  { path: myTasksPath, label: 'workflows.myTasks', icon: CheckIcon, component: MyTasks, permission: 'submissions:read', allowWorkspace: true },
  { path: formsPath, label: 'navigation.forms', icon: FileIcon, component: FormList, permission: ['forms:read', 'forms:create'], allowWorkspace: true, activeFor: [formDetailsPattern, formInboxPattern, formAnalyticsPattern, formWorkflowsPattern] },
  { path: dashboardsPath, label: 'dashboards.title', icon: ChartIcon, component: Dashboards, permission: 'analytics:manage', activeFor: dashboardDetailPattern },
  { path: dashboardDetailPattern, label: 'dashboards.title', icon: PulseIcon, component: Dashboards, permission: 'analytics:manage', navigation: false },
  { path: formDetailsPattern, label: 'navigation.forms', icon: FileIcon, component: FormDetails, permission: 'forms:read', allowWorkspace: true, navigation: false },
  { path: formResponseEditPattern, label: 'inbox.editResponseValues', icon: FileIcon, component: FormResponseEdit,
    permission: 'submissions:edit', allowWorkspace: true, navigation: false, fullscreen: true },
  { path: formAnalyticsPattern, label: 'analytics.title', icon: FileIcon, component: FormAnalytics,
    permission: 'analytics:read', allowWorkspace: true, navigation: false },
  { path: formInboxPattern, label: 'inbox.title', icon: FileIcon, component: FormInbox, permission: 'submissions:read', allowWorkspace: true, navigation: false },
  { path: formWorkflowsPattern, label: 'workflows.title', icon: FileIcon, component: FormWorkflows,
    permission: 'workflows:manage', allowWorkspace: true, navigation: false },
  { path: formDocumentsPattern, label: 'navigation.forms', icon: FileIcon, component: FormDocuments,
    permission: 'documents:manage', allowWorkspace: true, navigation: false, fullscreen: true },
  { path: formBuilderPreviewPattern, label: 'builder.preview', icon: FileIcon, component: FormBuilderPreview,
    permission: 'forms:edit', allowWorkspace: true, navigation: false, fullscreen: true },
  { path: formBuilderPattern, label: 'navigation.forms', icon: FileIcon, component: FormBuilder, permission: 'forms:read', allowWorkspace: true, navigation: false, fullscreen: true },
  { path: '/admin/settings/general', label: 'navigation.general', component: Organization, group: 'organization', icon: BuildingIcon, permission: 'tenant:read' },
  { path: '/admin/settings/notifications', label: 'navigation.notifications', component: Notifications, group: 'organization', icon: MailIcon, permission: 'plugins:manage' },
  { path: themesPath, label: 'navigation.themes', component: Themes, group: 'organization', icon: PaletteIcon, permission: 'themes:manage' },
  { path: domainsPath, label: 'navigation.domains', component: Domains, group: 'organization', icon: GlobeIcon, permission: 'domains:manage' },
  { path: datasetsPath, label: 'navigation.datasets', component: Datasets, group: 'organization', section: 'integrations', icon: DatabaseIcon, permission: 'datasets:manage' },
  { path: scriptsPath, label: 'navigation.scripts', component: Scripts, group: 'organization', section: 'integrations', icon: CodeIcon, permission: 'tenant:manage' },
  { path: '/admin/settings/ai', label: 'navigation.ai', component: OrganizationAi, group: 'organization', section: 'integrations', icon: SparkleIcon, permission: 'tenant:read', activeFor: '/admin/settings/ai/usage' },
  { path: '/admin/settings/ai/usage', label: 'ai.usageTitle', component: OrganizationAiUsage, icon: PulseIcon, permission: 'tenant:read', navigation: false },
  { path: webhooksPath, label: 'navigation.webhooks', component: Webhooks, group: 'organization', section: 'integrations', icon: WebhookIcon, permission: 'webhooks:manage' },
  { path: '/admin/settings/members', label: 'navigation.members', component: Members, group: 'organization', section: 'access', icon: UsersIcon, permission: 'members:manage' },
  { path: '/admin/settings/roles', label: 'navigation.roles', component: Roles, group: 'organization', section: 'access', icon: ShieldIcon, permission: 'roles:manage' },
  { path: '/admin/settings/workspaces', label: 'navigation.workspaces', component: Workspaces, group: 'organization', section: 'access', icon: FolderIcon, permission: 'workspaces:manage' },
  { path: '/admin/settings/api-keys', label: 'navigation.apiKeys', component: ApiKeys, group: 'organization', section: 'integrations', icon: KeyIcon, permission: 'apikeys:manage' },
  { path: '/admin/settings/plugins', label: 'navigation.plugins', component: Plugins, group: 'organization', section: 'integrations', icon: PuzzleIcon, permission: 'plugins:read' },
  { path: '/admin/settings/privacy', label: 'navigation.privacy', component: Privacy, group: 'organization', section: 'compliance', icon: LockIcon, permission: 'gdpr:manage' },
  { path: '/admin/settings/audit', label: 'navigation.audit', component: Audit, group: 'organization', section: 'compliance', icon: HistoryIcon, permission: 'audit:read' },
  { path: platformHomePath, label: 'navigation.home', group: 'platform', icon: GridIcon },
  { path: '/admin/platform/tenants', label: 'navigation.platform', component: PlatformTenants, group: 'platform', icon: BuildingIcon },
  { path: '/admin/platform/plans', label: 'navigation.platformPlans', component: PlatformPlans, group: 'platform', icon: LayersIcon },
  { path: '/admin/platform/ai/pricing', label: 'navigation.platformPricing', component: PlatformPrices, group: 'platform', icon: CoinsIcon },
  { path: '/admin/platform/ai/usage', label: 'navigation.platformAiUsage', component: PlatformAiUsage, group: 'platform', icon: SparkleIcon },
  { path: '/admin/platform/plugins', label: 'navigation.platformPlugins', component: PlatformPlugins, group: 'platform', icon: PuzzleIcon },
  { path: '/admin/platform/jobs', label: 'navigation.platformJobs', component: PlatformJobs, group: 'platform', icon: GaugeIcon },
  { path: platformSessionsPath, label: 'navigation.platformSessions', component: PlatformSessions, group: 'platform', icon: KeyIcon },
  { path: accountSecurityPath, label: 'navigation.security', component: Security, group: 'account', icon: ShieldIcon },
]

function allowed(profile: AccountProfile, page: ProtectedPage): boolean {
  if (page.group === 'platform') return profile.user.isPlatformAdmin
  const { permission } = page
  return !permission || (typeof permission === 'string' ? [permission] : permission)
    .some(value => hasPermission(profile, value, page.allowWorkspace))
}

function Loading() {
  const { t } = useMessages()
  return <p role="status">{t('app.loading')}</p>
}

function PageLoading() {
  const { t } = useMessages()
  return <div role="status" className={styles.loading}><span className={styles.visuallyHidden}>{t('app.loading')}</span><Skeleton /><Skeleton /><Skeleton /><Skeleton /></div>
}

function Redirect({ path, reloadDocument = false }: { readonly path: string; readonly reloadDocument?: boolean }) {
  useEffect(() => {
    if (reloadDocument) window.location.replace(path)
    else navigate(path, true)
  }, [path, reloadDocument])
  return <Loading />
}

function SignInEntry({ url, atSetup, email }: { readonly url: URL; readonly atSetup: boolean; readonly email: string | undefined }) {
  const client = useApi()
  const { t } = useMessages()
  const [setup, retry] = useResource(client.setupStatus)
  const destination = afterLogin(url)
  if (setup.kind === 'loading') return <Loading />
  if (atSetup) {
    if (setup.kind === 'error') {
      return <><RequestError error={setup.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>
    }
    return setup.value.required
      ? <Setup destination={destination} publicUrl={setup.value.publicUrl ?? url.origin}
          smtpSetupAvailable={setup.value.smtpSetupAvailable === true} />
      : <Redirect path={loginPath(destination)} />
  }
  if (setup.kind === 'ready' && setup.value.required) {
    return <Redirect path={setupEntryPath(destination)} />
  }
  return <Login key={url.search} url={url} prefilledEmail={email} />
}

function Admin() {
  const url = useRoute()
  const { t, locale, setLocale } = useMessages()
  const client = useApi()
  const [session, retry] = useResource(client.profile)
  const profile = session.kind === 'ready' ? session.value : null
  const { pathname } = url
  const tenantId = profile?.activeTenantId
  const platformPath = pathname === platformHomePath || pathname.startsWith(platformHomePath + '/')
  const extensionRoute = pathname.startsWith('/admin/extensions/')
  const catalogPath = extensionRoute || matchPath('/admin/settings/plugins', pathname) ? pathname : null
  const [extensionCatalog] = useResource(useCallback(async signal => {
    if (!tenantId || platformPath) return null
    return { pathname: catalogPath, catalog: await client.adminPages(signal) }
  }, [client, tenantId, platformPath, catalogPath]))
  const refreshSession = useEffectEvent(retry)
  useEffect(() => {
    if (profile) return watchAdminSession(document.body, profile, client.profile, () => refreshSession())
  }, [client, profile])
  const accountLocale = profile?.user.locale
  useEffect(() => {
    if (accountLocale && !storedLanguage()) setLocale(languageOf(accountLocale))
  }, [accountLocale, setLocale])
  useEffect(() => { document.documentElement.lang = locale }, [locale])

  if (matchPath('/admin/invitations/accept', pathname)) {
    return <PublicFrame signedIn={profile !== null}><Suspense fallback={<Loading />}><Invitation token={url.hash.slice(1)} signedIn={profile !== null} /></Suspense></PublicFrame>
  }
  if (session.kind === 'loading') return <PublicFrame><Loading /></PublicFrame>
  const login = matchPath('/admin/login', pathname)
  const atSetup = matchPath(setupPath, pathname) !== null
  if (login || atSetup) {
    if (profile && !(login && (url.searchParams.has('recovery') || workAccountTenant(url) || organizationSignInMode(url)))) {
      const destination = localSignInDestination(afterLogin(url), url.searchParams.get('tenant') ?? '')
      return <PublicFrame><Redirect path={destination} reloadDocument /></PublicFrame>
    }
    return <PublicFrame signedIn={profile !== null}><Suspense fallback={<Loading />}>
      {login && url.searchParams.has('challengeId') ? <Login key={url.search} url={url} /> : <SignInEntry url={url} atSetup={atSetup} email={profile?.user.email} />}
    </Suspense></PublicFrame>
  }
  if (!profile) {
    const error = session.kind === 'error' ? session.error : null
    return <PublicFrame>{error instanceof WrongformApiError && error.status === 401
      ? <Redirect path={loginPath(pathname + url.search + url.hash)} />
      : <><RequestError error={error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
    </PublicFrame>
  }

  const current = pages.find(page => matchPath(page.path, pathname))
  const platform = current?.group === 'platform' && profile.user.isPlatformAdmin
  const organizationRoute = extensionRoute || current?.group !== 'platform' && (current?.path === homePath || current?.permission)
  const organization = url.searchParams.get('organization') ?? ''
  const slug = organizationSlug(organization)
  if (organizationRoute && (slug || /^tnt_[0-9A-HJKMNP-TV-Z]{26}$/u.test(organization))) {
    const requested = profile.memberships.find(member => member.tenantId === organization || member.tenantSlug === slug)
    if (!requested || profile.activeTenantId !== requested.tenantId) {
      return <PublicFrame signedIn><WorkspaceEntry profile={profile} organization={requested?.tenantId ?? organization}
        destination={pathname + url.search + url.hash} /></PublicFrame>
    }
    if (slug) {
      const destination = new URL(url)
      destination.searchParams.delete('organization')
      return <PublicFrame signedIn><Redirect path={pathname + destination.search + destination.hash} /></PublicFrame>
    }
  }
  if (current?.path === homePath && !profile.memberships.length && profile.user.isPlatformAdmin) {
    return <PublicFrame><Redirect path={platformHomePath} /></PublicFrame>
  }
  if (organizationRoute && !profile.activeTenantId && profile.memberships.length) {
    return <PublicFrame signedIn><WorkspaceEntry profile={profile} destination={pathname + url.search + url.hash} /></PublicFrame>
  }
  const accessible = pages.filter(page => allowed(profile, page) && (page.group === 'account' || (page.group === 'platform') === platform))
  const result = extensionCatalog.kind === 'ready' ? extensionCatalog.value : null
  const extensions = result && result.catalog.tenantId === tenantId && !platform ? result.catalog.pages : []
  const extension = extensionRoute && result?.pathname === pathname ? extensions.find(page => matchPath(page.path, pathname)) : undefined
  const visible: NavigationPage[] = accessible.filter(page => page.navigation !== false)
  for (const { path, id, nav } of extensions) {
    if (nav) visible.push({ path, label: 'navigation.plugins', icon: LayersIcon,
      displayLabel: resolveText(nav.label, locale, 'en') || Object.values(nav.label)[0] || id,
      ...(path.split('/')[4] === 'settings' && { group: 'organization' as const }) })
  }
  const Page = current?.component
  const content = Page ? <Page /> : <Overview profile={profile} pages={visible} platform={platform} />
  const overviewPath = platform ? platformHomePath : homePath
  if (current?.fullscreen && accessible.includes(current)) {
    const formId = matchPath(formBuilderPattern, pathname)?.formId ?? matchPath(formBuilderPreviewPattern, pathname)?.formId
    return <FullscreenFrame key={pathname}><TenantScope profile={profile}>
      <EditorBoundary key={pathname} {...(formId && { formId })}>
        <Suspense fallback={formId ? <EditorLoading formId={formId} /> : <div className="p-6"><Loading /></div>}>{content}</Suspense>
      </EditorBoundary>
    </TenantScope></FullscreenFrame>
  }
  return <AppShell profile={profile} pages={visible} pathname={pathname} platform={platform}>
    <Suspense fallback={<PageLoading />}>
      {extensionRoute && extensionCatalog.kind !== 'error' && tenantId && result?.pathname !== pathname ? <PageLoading />
      : extension ? <TenantScope profile={profile}><ExtensionPage key={tenantId + extension.path + extension.moduleUrl} page={extension} /></TenantScope>
      : extensionRoute && extensionCatalog.kind === 'error' ? <RequestError error={extensionCatalog.error} />
      : !current || !accessible.includes(current) ? <>
        <PageHeading>{t(current ? 'app.noAccess' : 'app.notFound')}</PageHeading><Link href={overviewPath}>{t('app.backHome')}</Link>
      </> : platform ? content : <TenantScope profile={profile}>{content}</TenantScope>}
    </Suspense>
  </AppShell>
}

function Root() {
  const [i18n] = useState(createAdminI18n)
  const { pathname } = useRoute()
  return <I18nProvider i18n={i18n}>{pathname === '/'
    ? <Suspense fallback={<Loading />}><InstallationHome /></Suspense>
    : <ApiProvider><Admin /></ApiProvider>}
  </I18nProvider>
}

const mount = document.getElementById('root')
if (mount) {
  const nonce = document.querySelector<HTMLScriptElement>('script[type="importmap"]')?.nonce
  if (nonce) setStyleNonce(nonce)
  createRoot(mount).render(<StrictMode><Root /></StrictMode>)
}
