import { useEffect, useMemo, useState } from 'react'
import { Input } from '@wrongform/ui'
import { guides } from './guide-content.js'
import type { Guide, GuideLocale } from './guide-content.js'
import { guideHref, searchGuides } from './guide-index.js'
import { ReferenceShell, useReferenceLocation } from './reference-shell.js'
import layout from './http-reference.module.css'
import styles from './guide-directory.module.css'

const messages = {
  en: {
    title: 'Documentation', introduction: 'Build forms, run approvals and operate your installation.',
    search: 'Search guides', placeholder: 'Search topics or instructions', results: 'guides',
    guides: 'Product guides', sections: 'On this page', empty: 'No guides match your search.',
    missing: 'The linked guide could not be found.',
  },
  tr: {
    title: 'Dokümantasyon', introduction: 'Form oluşturun, onay süreçlerini yürütün ve kurulumunuzu yönetin.',
    search: 'Rehberlerde ara', placeholder: 'Konu veya talimat arayın', results: 'rehber',
    guides: 'Ürün rehberleri', sections: 'Bu sayfada', empty: 'Aramanızla eşleşen rehber yok.',
    missing: 'Bağlantıdaki rehber bulunamadı.',
  },
} as const

function GuideArticle({ guide, locale }: { readonly guide: Guide; readonly locale: GuideLocale }) {
  const t = messages[locale]
  return (
    <article id={`guide/${guide.id}`} className={`${layout.detail} ${styles.article}`} aria-labelledby="guide-title">
      <header className={layout.detailHeader}>
        <h2 id="guide-title">{guide.title[locale]}</h2>
        <p>{guide.summary[locale]}</p>
        {guide.sections.length > 1 && <nav className={styles.contents} aria-label={t.sections}>
          {guide.sections.map(section => <a key={section.id} href={guideHref(`#${guide.id}/${section.id}`, locale)}>{section.title[locale]}</a>)}
        </nav>}
      </header>
      {guide.sections.map(section => {
        const anchor = `guide/${guide.id}/${section.id}`
        return <section key={section.id} id={anchor} className={`${layout.section} ${styles.section}`} aria-labelledby={`${anchor}-title`}>
          <h3 id={`${anchor}-title`}>{section.title[locale]}</h3>
          {section.paragraphs?.[locale].map(paragraph => <p key={paragraph}>{paragraph}</p>)}
          {section.steps && <ol>{section.steps[locale].map(step => <li key={step}>{step}</li>)}</ol>}
          {section.code && <pre className={layout.schema} role="region" tabIndex={0} aria-labelledby={`${anchor}-title`}><code>{section.code}</code></pre>}
          {section.links && <ul className={styles.links}>{section.links.map(({ target, label }) => <li key={target}><a href={guideHref(target, locale)}>{label[locale]}</a></li>)}</ul>}
        </section>
      })}
    </article>
  )
}

export function GuideDirectory() {
  const { locale, hash } = useReferenceLocation(messages)
  const [search, setSearch] = useState('')
  const t = messages[locale]
  const matches = useMemo(() => searchGuides(guides, search, locale), [search, locale])
  const [prefix, id] = hash.split('/')
  const requested = prefix === 'guide' ? guides.find(guide => guide.id === id) : undefined
  const active = search.trim() ? matches.find(guide => guide === requested) ?? matches[0] : hash ? requested : guides[0]
  const activeId = active?.id
  useEffect(() => {
    if (hash && activeId === id) document.getElementById(hash)?.scrollIntoView({ block: 'start' })
  }, [hash, activeId, id])

  return (
    <ReferenceShell locale={locale} section="guides" title={t.title} subtitle={t.introduction} anchor={requested ? hash : undefined}>
      <div className={layout.layout}>
        <aside className={layout.sidebar}>
          <label htmlFor="guide-search">{t.search}</label>
          <Input id="guide-search" type="search" value={search} placeholder={t.placeholder} onChange={event => setSearch(event.currentTarget.value)} />
          <p className={layout.resultCount} role="status">{matches.length} {t.results}</p>
          <nav aria-label={t.guides} className={`${layout.endpointList} ${styles.guideList}`}>
            {matches.map(guide => <a key={guide.id} href={guideHref(`#${guide.id}`, locale)}
              onClick={() => setSearch('')} aria-current={guide.id === activeId ? 'location' : undefined}>{guide.title[locale]}</a>)}
          </nav>
        </aside>
        <main className={layout.main} id="reference-main" tabIndex={-1}>
          {active ? <GuideArticle guide={active} locale={locale} /> : <p>{search.trim() ? t.empty : t.missing}</p>}
        </main>
      </div>
    </ReferenceShell>
  )
}
