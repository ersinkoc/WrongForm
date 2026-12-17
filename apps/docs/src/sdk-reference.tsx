import { useMemo, useState } from 'react'
import { Input, Select } from '@wrongform/ui'
import { ReferenceShell, useReferenceAnchor, useReferenceAsset, useReferenceLocation } from './reference-shell.js'
import { filterSdkEntries, parseSdkReference } from './sdk-reference-data.js'
import type { SdkReferenceEntry } from './sdk-reference-data.js'
import styles from './http-reference.module.css'

const messages = {
  en: {
    title: 'Plugin SDK reference', search: 'Search SDK exports', placeholder: 'Type, function or exported name', entries: 'SDK exports',
    results: 'exports', entryPoint: 'Package entry', all: 'Both package entries', details: 'Export details', imports: 'Available from',
    declaration: 'TypeScript declaration', alias: 'Declared as', deprecated: 'Deprecated', download: 'Download SDK catalog',
    loading: 'Loading the packaged SDK declarations…', unavailable: 'The packaged SDK declarations are unavailable.',
    empty: 'No exports match your search.', missing: 'The linked export is unavailable in this SDK version.',
    kinds: { interface: 'Interface', type: 'Type', class: 'Class', function: 'Function', enum: 'Enum', namespace: 'Namespace', variable: 'Variable' },
  },
  tr: {
    title: 'Eklenti SDK referansı', search: 'SDK dışa aktarımlarını ara', placeholder: 'Tip, işlev veya dışa aktarılan ad', entries: 'SDK dışa aktarımları',
    results: 'dışa aktarım', entryPoint: 'Paket girişi', all: 'İki paket girişi de', details: 'Dışa aktarım ayrıntıları', imports: 'Kullanılabilir girişler',
    declaration: 'TypeScript deklarasyonu', alias: 'Deklarasyondaki ad', deprecated: 'Kullanımdan kaldırılıyor', download: 'SDK kataloğunu indir',
    loading: 'Paketlenmiş SDK deklarasyonları yükleniyor…', unavailable: 'Paketlenmiş SDK deklarasyonları bulunamadı.',
    empty: 'Aramanızla eşleşen dışa aktarım yok.', missing: 'Bağlantıdaki dışa aktarım bu SDK sürümünde bulunamadı.',
    kinds: { interface: 'Arayüz', type: 'Tip', class: 'Sınıf', function: 'İşlev', enum: 'Enum', namespace: 'Ad alanı', variable: 'Değişken' },
  },
} as const
type Messages = (typeof messages)[keyof typeof messages]

function ExportDetails({ entry, messages: t }: { readonly entry: SdkReferenceEntry; readonly messages: Messages }) {
  return (
    <article id={entry.id} className={styles.detail} aria-labelledby="export-title">
      <header className={styles.detailHeader}>
        <div className={styles.endpoint}>
          <span className={styles.method}>{t.kinds[entry.kind]}</span>
          {entry.deprecated && <span className={styles.muted}>{t.deprecated}</span>}
        </div>
        <h2 id="export-title">{entry.name}</h2>
        {entry.description && <p className={styles.exportDescription}>{entry.description}</p>}
        <dl className={styles.auth}>
          <div><dt>{t.imports}</dt>{entry.imports.map(source => <dd key={source}><code>{source}</code></dd>)}</div>
          {entry.declaredName !== entry.name && <div><dt>{t.alias}</dt><dd><code>{entry.declaredName}</code></dd></div>}
        </dl>
      </header>
      <section className={styles.section} aria-labelledby="declaration-title">
        <h3 id="declaration-title">{t.declaration}</h3>
        <pre className={styles.schema} role="region" tabIndex={0} aria-labelledby="declaration-title"><code>{entry.declaration}</code></pre>
      </section>
    </article>
  )
}

export function SdkReference() {
  const { locale, hash } = useReferenceLocation(messages)
  const { data, unavailable } = useReferenceAsset('./sdk-reference.json', parseSdkReference)
  const [search, setSearch] = useState('')
  const [entryPoint, setEntryPoint] = useState('all')
  const t = messages[locale]
  const filtered = useMemo(() => data ? filterSdkEntries(data.entries, search, entryPoint === 'all' ? '' : entryPoint) : [], [data, search, entryPoint])
  const active = hash ? data?.entries.find(entry => entry.id === hash) : filtered[0]
  useReferenceAnchor(hash, active?.id)

  return (
    <ReferenceShell locale={locale} section="sdk" title={t.title}
      subtitle={data ? `${data.name} · v${data.version}` : undefined}
      download={data ? { label: t.download, href: './sdk-reference.json' } : undefined} anchor={hash ? active?.id : undefined}>
      {data ? <div className={styles.layout}>
        <aside className={styles.sidebar}>
          <label htmlFor="sdk-search">{t.search}</label>
          <Input id="sdk-search" type="search" value={search} placeholder={t.placeholder} onChange={event => setSearch(event.currentTarget.value)} />
          <Select value={entryPoint} triggerProps={{ 'aria-label': t.entryPoint }} onValueChange={setEntryPoint}
            options={[{ value: 'all', label: t.all }, { value: data.name, label: data.name }, { value: `${data.name}/client`, label: `${data.name}/client` }]} />
          <p className={styles.resultCount} role="status">{filtered.length} {t.results}</p>
          <nav aria-label={t.entries} className={`${styles.endpointList} ${styles.sdkList}`}>
            {filtered.map(entry => <a key={entry.id} href={`#${entry.id}`} aria-current={entry.id === active?.id ? 'location' : undefined}>
              <span className={styles.endpointLabel}><code>{entry.name}</code><span>{t.kinds[entry.kind]}</span></span>
            </a>)}
          </nav>
        </aside>
        <main className={styles.main} id="reference-main" tabIndex={-1} aria-label={t.details}>
          {active ? <ExportDetails entry={active} messages={t} /> : <p>{hash ? t.missing : t.empty}</p>}
        </main>
      </div> : <main id="reference-main" tabIndex={-1}><p role="status">{unavailable ? t.unavailable : t.loading}</p></main>}
    </ReferenceShell>
  )
}
