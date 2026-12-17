import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { themeAttributes } from '@wrongform/ui'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import styles from './http-reference.module.css'

type Locale = 'en' | 'tr'
const navigation = {
  en: { gallery: 'Component gallery', http: 'HTTP API', sdk: 'Plugin SDK', navigation: 'Documentation', skip: 'Skip to reference' },
  tr: { gallery: 'Bileşen galerisi', http: 'HTTP API', sdk: 'Eklenti SDK’sı', navigation: 'Dokümantasyon', skip: 'Referansa geç' },
} as const

export function useReferenceLocation(messages: Readonly<Record<Locale, { readonly title: string }>>) {
  const [locale] = useState<Locale>(() => new URLSearchParams(location.search).get('lang') === 'tr' ? 'tr' : 'en')
  const [hash, setHash] = useState(() => location.hash.slice(1))
  const title = messages[locale].title
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = `WrongForm · ${title}`
    function updateHash() { setHash(location.hash.slice(1)) }
    window.addEventListener('hashchange', updateHash)
    return () => { window.removeEventListener('hashchange', updateHash) }
  }, [locale, title])
  return { locale, hash }
}

export function useReferenceAsset<T>(source: string, parse: (input: unknown) => T) {
  const [data, setData] = useState<T>()
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    const request = new AbortController()
    async function load() {
      const response = await fetch(source, { signal: request.signal })
      if (!response.ok) throw new Error('Reference download failed')
      const raw: unknown = await response.json()
      const loaded = parse(raw)
      if (!request.signal.aborted) setData(loaded)
    }
    void load().catch(() => { if (!request.signal.aborted) setUnavailable(true) })
    return () => { request.abort() }
  }, [source, parse])
  return { data, unavailable }
}

export function useReferenceAnchor(hash: string, selectedId?: string) {
  useEffect(() => {
    if (hash && hash === selectedId && matchMedia('(max-width: 46rem)').matches) {
      document.getElementById(hash)?.scrollIntoView({ block: 'start' })
    }
  }, [hash, selectedId])
}

export function ReferenceShell({ locale, section, title, subtitle, download, anchor, children }: {
  readonly locale: Locale; readonly section: 'http' | 'sdk'; readonly title: string;
  readonly subtitle?: string | undefined; readonly download?: { readonly label: string; readonly href: string } | undefined;
  readonly anchor?: string | undefined; readonly children: ReactNode;
}) {
  const t = navigation[locale]
  const suffix = anchor ? `#${anchor}` : ''
  return (
    <div {...themeAttributes({ mode: 'system' })} className={styles.page}>
      <a className={styles.skip} href="#reference-main" onClick={event => {
        event.preventDefault()
        document.getElementById('reference-main')?.focus()
      }}>{t.skip}</a>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <a className={styles.brand} href="./">WrongForm</a>
          <nav className={styles.topLinks} aria-label={t.navigation}>
            <a href="./">{t.gallery}</a>
            <a href={`./api.html?lang=${locale}`} aria-current={section === 'http' ? 'page' : undefined}>{t.http}</a>
            <a href={`./sdk.html?lang=${locale}`} aria-current={section === 'sdk' ? 'page' : undefined}>{t.sdk}</a>
            <div className={styles.languages}>
              <a href={`?lang=en${suffix}`} lang="en" aria-current={locale === 'en' ? 'true' : undefined}>EN</a>
              <a href={`?lang=tr${suffix}`} lang="tr" aria-current={locale === 'tr' ? 'true' : undefined}>TR</a>
            </div>
          </nav>
        </div>
      </header>
      <div className={styles.container}>
        <header className={styles.pageHeader}>
          <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
          {download && <a className={styles.download} href={download.href} download>{download.label}</a>}
        </header>
        {children}
      </div>
    </div>
  )
}
