import { Button, Field, FileIcon, Select } from '@wrongform/ui'
import type { AccountProfile } from '@wrongform/sdk'
import { WrongformApiError } from '@wrongform/sdk'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { RequestError, useAction, useApi } from './api.js'
import { languageOf, rememberLanguage, useMessages } from './i18n.js'
import type { Message } from './i18n.js'
import { homePath, Link, loginPath, matchPath } from './router.js'
import styles from './app.module.css'

export interface NavigationPage { readonly path: string; readonly label: Message }

function Brand() {
  return <Link href={homePath} className={styles.brand}><span><FileIcon width={19} height={19} /></span>WrongForm</Link>
}

function LanguagePicker() {
  const { t, locale, setLocale } = useMessages()
  return <Field label={t('navigation.language')} className={styles.language}>{control =>
    <Select value={locale} options={[{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }]} triggerProps={control}
      onValueChange={value => { const next = languageOf(value); rememberLanguage(next); setLocale(next) }} />}</Field>
}

export function PublicFrame({ children }: { readonly children: ReactNode }) {
  const { t } = useMessages()
  return <div className={styles.publicFrame}>
    <aside className={styles.publicBrand}>
      <Brand />
      <p>{t('auth.workspace')}</p>
    </aside>
    <div className={styles.publicBody}>
      <header className={styles.publicHeader}><LanguagePicker /></header>
      <main className={styles.authPanel}>{children}</main>
    </div>
  </div>
}

export function AppShell({ profile, pages, pathname, children }: {
  readonly profile: AccountProfile
  readonly pages: readonly NavigationPage[]
  readonly pathname: string
  readonly children: ReactNode
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const main = useRef<HTMLElement>(null)
  useEffect(() => main.current?.focus(), [pathname])

  function chooseTenant(tenantId: string) {
    void run(async () => { await client.selectTenant(tenantId); window.location.reload() })
  }

  function signOut() {
    void run(async () => {
      try { await client.logout() } catch (failure) {
        if (!(failure instanceof WrongformApiError) || failure.code !== 'auth.unauthenticated') throw failure
      }
      window.location.replace(loginPath())
    })
  }

  return <div className={styles.shell}>
    <a href="#content" className={styles.skip}>{t('navigation.skip')}</a>
    <aside className={styles.sidebar}>
      <Brand />
      {profile.memberships.length > 0 && <Field label={t('navigation.tenant')}>{control =>
        <Select value={profile.activeTenantId ?? ''} placeholder={t('navigation.chooseTenant')} disabled={busy} triggerProps={control}
          onValueChange={chooseTenant} options={profile.memberships.map(member => ({ value: member.tenantId, label: member.tenantName }))} />}</Field>}
      <nav aria-label={t('navigation.label')}>
        <ul className={styles.navigation}>{pages.map(page => <li key={page.path}>
          <Link href={page.path} aria-current={matchPath(page.path, pathname) ? 'page' : undefined}>{t(page.label)}</Link>
        </li>)}</ul>
      </nav>
    </aside>
    <section className={styles.application}>
      <header className={styles.topbar}>
        <div className={styles.account}><strong>{profile.user.name}</strong><span>{profile.user.email}</span></div>
        <LanguagePicker />
        <Button variant="secondary" disabled={busy} onClick={signOut}>{t('navigation.logout')}</Button>
      </header>
      <main className={styles.content} id="content" ref={main} tabIndex={-1}>
        <RequestError error={error} />
        {children}
      </main>
    </section>
  </div>
}
