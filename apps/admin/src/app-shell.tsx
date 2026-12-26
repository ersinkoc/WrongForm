import { AlertDialog, BuildingIcon, Button, ChevronEndIcon, CloseIcon, Dialog, Field, FileIcon, IconButton, MenuIcon, Popover, Select, ShieldIcon } from '@wrongform/ui'
import type { IconProps } from '@wrongform/ui'
import type { AccountProfile } from '@wrongform/sdk'
import { WrongformApiError } from '@wrongform/sdk'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { RequestError, useAction, useApi } from './api.js'
import { languageOf, rememberLanguage, useMessages } from './i18n.js'
import type { Message } from './i18n.js'
import { NotificationBell } from './notification-bell.js'
import { homePath, Link, loginPath, matchPath, myTasksPath, platformHomePath, accountSecurityPath, tenantSignInContinuation } from './router.js'
import styles from './app.module.css'

export interface NavigationPage {
  readonly path: string
  readonly label: Message
  readonly displayLabel?: string
  readonly icon: ComponentType<IconProps>
  readonly group?: 'organization' | 'platform' | 'account'
  /** Splits the organization group of the menu. */
  readonly section?: 'access' | 'integrations' | 'compliance'
  readonly activeFor?: string | readonly string[]
}

function isActive(page: NavigationPage, pathname: string): boolean {
  return Boolean([page.path, ...typeof page.activeFor === 'string' ? [page.activeFor] : page.activeFor ?? []].some(path => matchPath(path, pathname)))
}

const navigationGroups = [
  { group: undefined, label: undefined },
  { group: 'organization', label: 'navigation.organizationGroup' },
  { group: 'organization', section: 'access', label: 'navigation.accessGroup' },
  { group: 'organization', section: 'integrations', label: 'navigation.integrationsGroup' },
  { group: 'organization', section: 'compliance', label: 'navigation.complianceGroup' },
  { group: 'platform', label: 'navigation.platformGroup' },
  { group: 'account', label: 'navigation.accountGroup' },
] as const satisfies readonly { group: NavigationPage['group'] | undefined; section?: NavigationPage['section']; label: Message | undefined }[]

export function Brand({ href = homePath, documentNavigation = false }: { readonly href?: string; readonly documentNavigation?: boolean }) {
  const content = <><span><FileIcon width={19} height={19} /></span>WrongForm</>
  return documentNavigation ? <a href={href} className={styles.brand}>{content}</a> : <Link href={href} className={styles.brand}>{content}</Link>
}

export function LanguagePicker() {
  const { t, locale, setLocale } = useMessages()
  return <Field label={t('navigation.language')} className={styles.language}>{control =>
    <Select value={locale} options={[{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }]} triggerProps={control}
      onValueChange={value => { const next = languageOf(value); rememberLanguage(next); setLocale(next) }} />}</Field>
}

async function revokeSession(client: ReturnType<typeof useApi>) {
  try { await client.logout() } catch (failure) {
    if (!(failure instanceof WrongformApiError) || failure.code !== 'auth.unauthenticated') throw failure
  }
}

function useDirectSignOut(trigger: RefObject<HTMLButtonElement | null>, returnTo?: string) {
  const { t } = useMessages()
  const client = useApi()
  const { error, run } = useAction()
  const [view, setView] = useState<'idle' | 'signingOut' | 'returning'>('idle')
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (view === 'signingOut') heading.current?.focus()
    if (view === 'returning') trigger.current?.focus()
  }, [view, trigger])

  function signOut() {
    heading.current?.focus()
    void run(async () => {
      setView('signingOut')
      await revokeSession(client)
      window.location.replace(loginPath(returnTo))
    })
  }

  const screen = view === 'signingOut' && createPortal(
    <main className={`${styles.signOutScreen} grid min-h-dvh place-items-center`}>
      <div className={styles.authPanel}>
        <h1 ref={heading} tabIndex={-1}>{t('navigation.logout')}</h1>
        {error ? <>
          <RequestError error={error} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={signOut}>{t('app.retry')}</Button>
            <Button variant="secondary" onClick={() => setView('returning')}>{t('navigation.returnAfterLogoutError')}</Button>
          </div>
        </> : <p role="status">{t('navigation.logoutPending')}</p>}
      </div>
    </main>,
    document.body,
  )
  return { signOut, screen }
}

function DirectSignOut() {
  const { t } = useMessages()
  const trigger = useRef<HTMLButtonElement>(null)
  const { signOut, screen } = useDirectSignOut(trigger)
  return <><Button ref={trigger} variant="secondary" onClick={signOut}>{t('navigation.logout')}</Button>{screen}</>
}

export function PublicFrame({ children, signedIn = false }: { readonly children: ReactNode; readonly signedIn?: boolean }) {
  const { t } = useMessages()
  return <div className={`${styles.publicFrame} grid min-h-dvh`}>
    <aside className={styles.publicBrand}>
      <Brand />
      <div className={styles.publicArt} aria-hidden="true">
        <div className={styles.previewSheet}>
          <span className={styles.previewIcon}><FileIcon width={27} height={27} /></span>
          <span className={styles.previewTitle} />
          <span className={styles.previewLine} />
          <span className={styles.previewInput} />
          <span className={styles.previewInput} />
          <span className={styles.previewAction} />
        </div>
      </div>
      <p>{t('auth.workspace')}</p>
    </aside>
    <div className={styles.publicBody}>
      <header className={styles.publicHeader}><LanguagePicker />{signedIn && <DirectSignOut />}</header>
      <main className={styles.authPanel}>{children}</main>
    </div>
  </div>
}

export function FullscreenFrame({ children }: { readonly children: ReactNode }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [signOut, setSignOut] = useState<'idle' | 'confirm' | 'requested' | 'complete'>('idle')
  useEffect(() => { if (signOut === 'complete') window.location.replace(loginPath()) }, [signOut])
  if (signOut === 'complete') return null

  return <div className={styles.editorFrame}>
    <header className={styles.editorBar}>
      <Brand documentNavigation />
      <AlertDialog.Root open={signOut !== 'idle'} onOpenChange={value => { if (!busy) setSignOut(value ? 'confirm' : 'idle') }}>
        <AlertDialog.Trigger asChild><Button variant="secondary">{t('navigation.logout')}</Button></AlertDialog.Trigger>
        <AlertDialog.Content className="grid gap-4" onEscapeKeyDown={event => {
          if (busy) event.preventDefault()
        }}>
          <AlertDialog.Title>{t('navigation.confirmLogout')}</AlertDialog.Title>
          <AlertDialog.Description>{t('navigation.editorLogoutDescription')}</AlertDialog.Description>
          {busy && <p role="status">{t('navigation.logoutPending')}</p>}
          {signOut === 'requested' && <RequestError error={error} />}
          <div className="flex flex-wrap justify-end gap-2" aria-busy={busy}>
            <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
            <Button variant="danger" disabled={busy} onClick={() => void run(async () => {
              setSignOut('requested')
              await revokeSession(client)
              setSignOut('complete')
            })}>{t('navigation.logout')}</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </header>
    <div className={styles.editorViewport} hidden={signOut === 'requested'}>{children}</div>
  </div>
}

function Navigation({ pages, pathname, onNavigate }: {
  readonly pages: readonly NavigationPage[]
  readonly pathname: string
  readonly onNavigate?: () => void
}) {
  const { t } = useMessages()
  return <nav className={styles.navGroups} aria-label={t('navigation.label')}>
    {navigationGroups.map(({ group, label, ...rest }) => {
      const section = 'section' in rest ? rest.section : undefined
      const entries = pages.filter(page => page.group === group && page.section === section)
      if (!entries.length) return null
      return <div key={section ?? group ?? 'overview'} className={styles.navGroup}>
        {label && <h2>{t(label)}</h2>}
        <ul className={styles.navigation}>{entries.map(entry => {
          const { path, label: link, icon: Icon } = entry
          return <li key={path}>
            <Link href={path} onClick={onNavigate} aria-current={isActive(entry, pathname) ? 'page' : undefined}>
              <Icon width={17} height={17} /><span>{entry.displayLabel ?? t(link)}</span>
            </Link>
          </li>
        })}</ul>
      </div>
    })}
  </nav>
}

export function AppShell({ profile, pages, pathname, platform, children }: {
  readonly profile: AccountProfile
  readonly pages: readonly NavigationPage[]
  readonly pathname: string
  readonly platform: boolean
  readonly children: ReactNode
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [menuOpen, setMenuOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [continuation, setContinuation] = useState<ReturnType<typeof tenantSignInContinuation>>(null)
  const main = useRef<HTMLElement>(null)
  const account = useRef<HTMLButtonElement>(null)
  const { signOut, screen: signOutScreen } = useDirectSignOut(account, platform ? platformHomePath : homePath)
  useEffect(() => {
    // Focus alone would scroll a long page past the top bar.
    main.current?.focus({ preventScroll: true })
    if (main.current && main.current.getBoundingClientRect().top < 0) window.scrollTo(0, 0)
  }, [pathname])
  const current = pages.find(page => isActive(page, pathname))
  const active = profile.memberships.find(member => member.tenantId === profile.activeTenantId)
  const name = platform ? t('home.platformTitle') : active?.tenantName ?? t('home.accountTitle')
  const initials = profile.user.name.trim().split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0] ?? '').join('').toLocaleUpperCase(locale)
  const hasScopeLink = profile.user.isPlatformAdmin && (!platform || profile.memberships.length > 0)
  const otherScope = hasScopeLink && <Link className={styles.scopeLink} href={platform ? homePath : platformHomePath}
    onClick={() => { setMenuOpen(false); setAccountOpen(false) }}>
    {platform ? <BuildingIcon width={16} height={16} /> : <ShieldIcon width={16} height={16} />}
    <span>{t(platform ? 'navigation.backToWorkspace' : 'home.platformTitle')}</span><ChevronEndIcon width={14} height={14} />
  </Link>

  function chooseTenant(tenantId: string) {
    setContinuation(null)
    void run(async () => {
      try { await client.selectTenant(tenantId) } catch (failure) {
        const member = profile.memberships.find(candidate => candidate.tenantId === tenantId)
        if (member && failure instanceof WrongformApiError) {
          setContinuation(tenantSignInContinuation(failure.code, member, pathname + window.location.search + window.location.hash))
        }
        throw failure
      }
      window.location.reload()
    })
  }

  return <div className={styles.shell}>
    <a href="#content" className={styles.skip}>{t('navigation.skip')}</a>
    <aside className={styles.sidebar}>
      <Brand href={platform ? platformHomePath : homePath} />
      <Navigation pages={pages} pathname={pathname} />
      {platform && otherScope}
    </aside>
    <div className={styles.application}>
      <header className={styles.topbar}>
        <div className={styles.crumbs}>
          <Dialog.Root open={menuOpen} onOpenChange={setMenuOpen}>
            <Dialog.Trigger asChild><IconButton className={styles.openMenu} label={t('navigation.openMenu')} variant="ghost"><MenuIcon /></IconButton></Dialog.Trigger>
            <Dialog.Content className={styles.drawer} portalContainer={document.body}>
              <div className={styles.drawerHeader}>
                <Dialog.Title>{t('navigation.label')}</Dialog.Title>
                <Dialog.Close asChild><IconButton label={t('navigation.closeMenu')} variant="ghost"><CloseIcon /></IconButton></Dialog.Close>
              </div>
              <Dialog.Description className={styles.visuallyHidden}>{t('navigation.menuDescription')}</Dialog.Description>
              <Navigation pages={pages} pathname={pathname} onNavigate={() => setMenuOpen(false)} />
              {platform && otherScope}
            </Dialog.Content>
          </Dialog.Root>
          <span className="min-w-0 truncate">{name}</span>
          {current && current.label !== 'navigation.home' && <span className={styles.crumbPage}>{current.displayLabel ?? t(current.label)}</span>}
        </div>
        {!platform && profile.memberships.length > 1 && <Field className={styles.tenantSwitcher} label={t('navigation.tenant')}>{control =>
          <Select value={profile.activeTenantId ?? ''} placeholder={t('navigation.chooseTenant')} disabled={busy} triggerProps={control}
            onValueChange={chooseTenant} options={profile.memberships.map(member => ({ value: member.tenantId, label: member.tenantName }))} />}</Field>}
        {!platform && active && pages.some(page => page.path === myTasksPath) && <NotificationBell key={active.tenantId} />}
        <Popover.Root open={accountOpen} onOpenChange={setAccountOpen}>
          <Popover.Trigger asChild><Button ref={account} className={styles.account} variant="ghost">
            <span className={styles.initials} aria-hidden="true">{initials}</span>
            <span className={styles.accountText}><strong>{profile.user.name}</strong>{' '}<span>{profile.user.email}</span></span>
          </Button></Popover.Trigger>
          <Popover.Content aria-label={t('navigation.accountDetails')} align="end" sideOffset={8} portalContainer={document.body}>
            <div className={styles.accountMenu}>
              <dl className={styles.profileDetails}>
                <div><dt>{t('home.account')}</dt><dd>{profile.user.email}</dd></div>
                <div><dt>{t('home.accountId')}</dt><dd><code>{profile.user.id}</code></dd></div>
              </dl>
              <LanguagePicker />
              {!platform && otherScope}
              <Button variant="secondary" disabled={busy} onClick={() => { setAccountOpen(false); signOut() }}>{t('navigation.logout')}</Button>
            </div>
          </Popover.Content>
        </Popover.Root>
        {signOutScreen}
      </header>
      <main className={styles.content} id="content" ref={main} tabIndex={-1}>
        <RequestError error={error} />
        {continuation && <div className="flex flex-wrap gap-3">
          <Link className={styles.secondaryLink} href={continuation.href}>
            {t(continuation.method === 'work' ? 'workspaceEntry.workSignIn' : continuation.method === 'renewal' ? 'workspaceEntry.renewSignIn' : 'workspaceEntry.verifySignIn')}
          </Link>
          {continuation.method === 'verification' && <Link className={styles.secondaryLink} href={accountSecurityPath}>{t('workspaceEntry.accountSecurity')}</Link>}
        </div>}
        {children}
      </main>
    </div>
  </div>
}
