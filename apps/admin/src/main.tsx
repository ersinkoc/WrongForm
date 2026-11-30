import { I18nProvider } from '@oxog/i18n-react'
import { WrongformApiError } from '@wrongform/sdk'
import type { AccountProfile } from '@wrongform/sdk'
import { Button, Card } from '@wrongform/ui'
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { ApiProvider, RequestError, TenantScope, useApi, useResource } from './api.js'
import { AppShell, PublicFrame } from './app-shell.js'
import type { NavigationPage } from './app-shell.js'
import { createAdminI18n, languageOf, storedLanguage, useMessages } from './i18n.js'
import { afterLogin, homePath, Link, loginPath, matchPath, navigate, setupPath, useRoute } from './router.js'
import styles from './app.module.css'
import { PageHeading } from './page-heading.js'

const Login = lazy(() => import('./pages/auth/login.js'))
const Setup = lazy(() => import('./pages/setup/setup.js'))
const Invitation = lazy(() => import('./pages/auth/invitation.js'))
const Security = lazy(() => import('./pages/auth/totp.js'))
const Organization = lazy(() => import('./pages/settings/organization.js'))
const Plugins = lazy(() => import('./pages/settings/plugins.js'))
const Audit = lazy(() => import('./pages/settings/audit.js'))
const Members = lazy(() => import('./pages/settings/members.js'))
const Roles = lazy(() => import('./pages/settings/roles.js'))
const Workspaces = lazy(() => import('./pages/settings/workspaces.js'))
const ApiKeys = lazy(() => import('./pages/settings/api-keys.js'))
const PlatformTenants = lazy(() => import('./pages/platform/tenants.js'))
const PlatformPlans = lazy(() => import('./pages/platform/plans.js'))
const PlatformPlugins = lazy(() => import('./pages/platform/plugins.js'))
const PlatformJobs = lazy(() => import('./pages/platform/jobs.js'))

interface ProtectedPage extends NavigationPage {
  readonly component?: ComponentType
  readonly permission?: string
  readonly platform?: true
}

const pages: readonly ProtectedPage[] = [
  { path: homePath, label: 'navigation.home' },
  { path: '/admin/settings/general', label: 'navigation.general', component: Organization, permission: 'tenant:read' },
  { path: '/admin/settings/members', label: 'navigation.members', component: Members, permission: 'members:manage' },
  { path: '/admin/settings/roles', label: 'navigation.roles', component: Roles, permission: 'roles:manage' },
  { path: '/admin/settings/workspaces', label: 'navigation.workspaces', component: Workspaces, permission: 'workspaces:manage' },
  { path: '/admin/settings/api-keys', label: 'navigation.apiKeys', component: ApiKeys, permission: 'apikeys:manage' },
  { path: '/admin/settings/plugins', label: 'navigation.plugins', component: Plugins, permission: 'plugins:read' },
  { path: '/admin/settings/audit', label: 'navigation.audit', component: Audit, permission: 'audit:read' },
  { path: '/admin/platform/tenants', label: 'navigation.platform', component: PlatformTenants, platform: true },
  { path: '/admin/platform/plans', label: 'navigation.platformPlans', component: PlatformPlans, platform: true },
  { path: '/admin/platform/plugins', label: 'navigation.platformPlugins', component: PlatformPlugins, platform: true },
  { path: '/admin/platform/jobs', label: 'navigation.platformJobs', component: PlatformJobs, platform: true },
  { path: '/admin/account/security', label: 'navigation.security', component: Security },
]

function allowed(profile: AccountProfile, page: ProtectedPage): boolean {
  if (page.platform) return profile.user.isPlatformAdmin
  return !page.permission || (profile.activeTenantId !== null && profile.permissions.tenant.includes(page.permission))
}

function Loading() {
  const { t } = useMessages()
  return <p role="status">{t('app.loading')}</p>
}

function Redirect({ path }: { readonly path: string }) {
  useEffect(() => navigate(path, true), [path])
  return <Loading />
}

function SignInEntry({ url, atSetup }: { readonly url: URL; readonly atSetup: boolean }) {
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
    const path = destination === homePath ? setupPath : `${setupPath}?${new URLSearchParams({ returnTo: destination })}`
    return <Redirect path={path} />
  }
  return <Login key={url.search} url={url} />
}

function Overview({ profile }: { readonly profile: AccountProfile }) {
  const { t } = useMessages()
  const membership = profile.memberships.find(member => member.tenantId === profile.activeTenantId)
  return <>
    <PageHeading>{t('navigation.home')}</PageHeading>
    <Card className={styles.overviewCard}>
      {membership ? <>
        <h2>{membership.tenantName}</h2>
        {profile.permissions.tenant.includes('tenant:read') && <Link href="/admin/settings/general">{t('navigation.general')}</Link>}
      </> : <p>{t(profile.memberships.length ? 'home.noTenant' : 'home.noMemberships')}</p>}
      <dl className={styles.details}>
        <div><dt>{t('home.account')}</dt><dd>{profile.user.email}</dd></div>
        <div><dt>{t('home.accountId')}</dt><dd><code>{profile.user.id}</code></dd></div>
      </dl>
    </Card>
  </>
}

function Admin() {
  const url = useRoute()
  const { t, locale, setLocale } = useMessages()
  const client = useApi()
  const [session, retry] = useResource(client.profile)
  const profile = session.kind === 'ready' ? session.value : null
  const accountLocale = profile?.user.locale
  useEffect(() => {
    if (accountLocale && !storedLanguage()) setLocale(languageOf(accountLocale))
  }, [accountLocale, setLocale])
  useEffect(() => { document.documentElement.lang = locale }, [locale])

  const { pathname } = url
  if (matchPath('/admin/invitations/accept', pathname)) {
    return <PublicFrame><Suspense fallback={<Loading />}><Invitation token={url.hash.slice(1)} signedIn={profile !== null} /></Suspense></PublicFrame>
  }
  if (session.kind === 'loading') return <PublicFrame><Loading /></PublicFrame>
  const login = matchPath('/admin/login', pathname)
  const atSetup = matchPath(setupPath, pathname) !== null
  if (login || atSetup) {
    if (profile) return <PublicFrame><Redirect path={afterLogin(url)} /></PublicFrame>
    return <PublicFrame><Suspense fallback={<Loading />}>
      {login && url.searchParams.has('challengeId') ? <Login key={url.search} url={url} /> : <SignInEntry url={url} atSetup={atSetup} />}
    </Suspense></PublicFrame>
  }
  if (!profile) {
    const error = session.kind === 'error' ? session.error : null
    return <PublicFrame>{error instanceof WrongformApiError && error.status === 401
      ? <Redirect path={loginPath(pathname + url.search)} />
      : <><RequestError error={error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
    </PublicFrame>
  }

  const visible = pages.filter(page => allowed(profile, page))
  const current = pages.find(page => matchPath(page.path, pathname))
  const Page = current?.component
  return <AppShell profile={profile} pages={visible} pathname={pathname}>
    <Suspense fallback={<Loading />}>
      {!current || !visible.includes(current) ? <>
        <PageHeading>{t(current ? 'app.noAccess' : 'app.notFound')}</PageHeading><Link href={homePath}>{t('app.backHome')}</Link>
      </> : Page ? <TenantScope profile={profile}><Page /></TenantScope> : <Overview profile={profile} />}
    </Suspense>
  </AppShell>
}

function Root() {
  const [i18n] = useState(createAdminI18n)
  return <I18nProvider i18n={i18n}><ApiProvider><Admin /></ApiProvider></I18nProvider>
}

const mount = document.getElementById('root')
if (mount) createRoot(mount).render(<StrictMode><Root /></StrictMode>)
