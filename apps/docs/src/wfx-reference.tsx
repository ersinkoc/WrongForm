import { useMemo, useState } from 'react'
import { Input } from '@wrongform/ui'
import { ReferenceShell, useReferenceAnchor, useReferenceAsset, useReferenceLocation } from './reference-shell.js'
import { filterWfxFunctions, parseWfxReference } from './wfx-reference-data.js'
import type { WfxFunction, WfxReferenceData } from './wfx-reference-data.js'
import layout from './http-reference.module.css'
import styles from './wfx-reference.module.css'

const manualSections = ['grammar', 'operators', 'context', 'types', 'limits'] as const
type ManualSection = (typeof manualSections)[number]

const messages = {
  en: {
    title: 'WFX expression reference', introduction: 'Grammar, operators and standard functions for form rules.',
    search: 'Search WFX functions', placeholder: 'Function name or signature', functions: 'Standard functions', results: 'functions',
    topics: 'Language topics', details: 'Reference details', signature: 'Signature', note: 'Specification note (Turkish)',
    download: 'Download WFX reference', empty: 'No functions match your search.', missing: 'The linked WFX entry is unavailable.',
    loading: 'Loading the WFX reference…', unavailable: 'The WFX reference is unavailable.',
    sections: { grammar: 'Grammar', operators: 'Operator precedence', context: 'Context references', types: 'Types', limits: 'Evaluation limits' },
    headers: {
      operators: ['Precedence', 'Operators'], context: ['Reference', 'Meaning'],
      types: ['Type', 'Values', 'Notes'], limits: ['Limit', 'Value', 'When exceeded'],
    },
    order: 'From highest to lowest precedence', sourceLanguage: 'Table descriptions follow the Turkish specification.',
  },
  tr: {
    title: 'WFX ifade referansı', introduction: 'Form kuralları için gramer, operatörler ve standart işlevler.',
    search: 'WFX işlevlerini ara', placeholder: 'İşlev adı veya imzası', functions: 'Standart işlevler', results: 'işlev',
    topics: 'Dil konuları', details: 'Referans ayrıntıları', signature: 'İmza', note: 'Belirtim notu',
    download: 'WFX referansını indir', empty: 'Aramanızla eşleşen işlev yok.', missing: 'Bağlantıdaki WFX kaydı bulunamadı.',
    loading: 'WFX referansı yükleniyor…', unavailable: 'WFX referansı bulunamadı.',
    sections: { grammar: 'Gramer', operators: 'Operatör önceliği', context: 'Bağlam referansları', types: 'Tipler', limits: 'Değerlendirme sınırları' },
    headers: {
      operators: ['Öncelik', 'Operatörler'], context: ['Referans', 'Anlam'],
      types: ['Tip', 'Değerler', 'Notlar'], limits: ['Sınır', 'Değer', 'Aşılırsa'],
    },
    order: 'En yüksek öncelikten en düşüğe', sourceLanguage: '',
  },
} as const
type Messages = (typeof messages)[keyof typeof messages]

function CodeText({ text }: { readonly text: string }) {
  return text.split(/(`[^`]+`)/u).map((part, index) => part.startsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : part)
}

function SpecTable({ headers, rows, label, turkish }: {
  readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[]; readonly label: string; readonly turkish: boolean;
}) {
  return <div className={styles.tableScroll}>
    <table className={styles.table} aria-labelledby={label}>
      <thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
      <tbody>{rows.map(([first, ...rest]) => <tr key={first} lang={turkish ? 'tr' : undefined}>
        <th scope="row"><CodeText text={first ?? ''} /></th>
        {rest.map((cell, index) => <td key={index}><CodeText text={cell} /></td>)}
      </tr>)}</tbody>
    </table>
  </div>
}

function ManualDetails({ section, data, messages: t }: {
  readonly section: ManualSection; readonly data: WfxReferenceData; readonly messages: Messages;
}) {
  const heading = `wfx-${section}-title`
  return <article id={section} className={layout.detail} aria-labelledby={heading}>
    <header className={layout.detailHeader}>
      <h2 id={heading}>{t.sections[section]}</h2>
      {section === 'operators' && <p className={layout.muted}>{t.order}</p>}
      {section !== 'grammar' && section !== 'operators' && t.sourceLanguage && <p className={layout.muted}>{t.sourceLanguage}</p>}
    </header>
    <div className={layout.section}>
      {section === 'grammar' ? <pre className={layout.schema} role="region" tabIndex={0} aria-labelledby={heading}><code>{data.grammar}</code></pre> : (
        <SpecTable headers={t.headers[section]} label={heading} turkish={section !== 'operators'}
          rows={section === 'operators' ? data.operators.map(item => [String(item.precedence), item.tokens.map(token => `\`${token}\``).join(' ')]) : data[section]} />
      )}
    </div>
  </article>
}

function FunctionDetails({ entry, messages: t }: { readonly entry: WfxFunction; readonly messages: Messages }) {
  return <article id={`function-${entry.name}`} className={layout.detail} aria-labelledby="function-title">
    <header className={layout.detailHeader}><h2 id="function-title">{entry.name}</h2></header>
    <section className={layout.section} aria-labelledby="signature-title">
      <h3 id="signature-title">{t.signature}</h3>
      <pre className={layout.schema} role="region" tabIndex={0} aria-labelledby="signature-title"><code>{entry.name}{entry.signature}</code></pre>
    </section>
    {entry.description && <section className={layout.section} aria-labelledby="wfx-note-title">
      <h3 id="wfx-note-title">{t.note}</h3>
      <p className={styles.note} lang="tr"><CodeText text={entry.description} /></p>
    </section>}
  </article>
}

export function WfxReference() {
  const { locale, hash } = useReferenceLocation(messages)
  const { data, unavailable } = useReferenceAsset('./wfx-reference.json', parseWfxReference)
  const [search, setSearch] = useState('')
  const t = messages[locale]
  const filtered = useMemo(() => data ? filterWfxFunctions(data.functions, search) : [], [data, search])
  const manual = manualSections.find(section => section === hash)
  const linked = data?.functions.find(entry => `function-${entry.name}` === hash)
  const searching = Boolean(search.trim())
  const visibleLink = linked && (!searching || filtered.includes(linked)) ? linked : undefined
  const active = visibleLink ?? (searching || !hash ? filtered[0] : undefined)
  const selectedSection = searching ? undefined : manual
  const selectedId = selectedSection ?? (active ? `function-${active.name}` : undefined)
  useReferenceAnchor(hash, selectedId)

  return <ReferenceShell locale={locale} section="wfx" title={t.title} subtitle={t.introduction}
    download={data ? { label: t.download, href: './wfx-reference.json' } : undefined} anchor={hash ? selectedId : undefined}>
    {data ? <div className={layout.layout}>
      <aside className={layout.sidebar}>
        <nav className={styles.topics} aria-label={t.topics}>
          {manualSections.map(section => <a key={section} href={`#${section}`} onClick={() => setSearch('')}
            aria-current={section === selectedSection ? 'location' : undefined}>{t.sections[section]}</a>)}
        </nav>
        <label htmlFor="wfx-search">{t.search}</label>
        <Input id="wfx-search" type="search" value={search} placeholder={t.placeholder} onChange={event => setSearch(event.currentTarget.value)} />
        <p className={layout.resultCount} role="status">{filtered.length} {t.results}</p>
        <nav className={`${layout.endpointList} ${layout.sdkList}`} aria-label={t.functions}>
          {filtered.map(entry => <a key={entry.name} href={`#function-${entry.name}`} onClick={() => setSearch('')}
            aria-current={`function-${entry.name}` === selectedId ? 'location' : undefined}><code>{entry.name}</code></a>)}
        </nav>
      </aside>
      <main className={layout.main} id="reference-main" tabIndex={-1} aria-label={t.details}>
        {selectedSection ? <ManualDetails section={selectedSection} data={data} messages={t} /> :
          active ? <FunctionDetails entry={active} messages={t} /> : <p>{search.trim() ? t.empty : t.missing}</p>}
      </main>
    </div> : <main id="reference-main" tabIndex={-1}><p role="status">{unavailable ? t.unavailable : t.loading}</p></main>}
  </ReferenceShell>
}
