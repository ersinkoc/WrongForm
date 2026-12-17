import { useEffect, useMemo, useState } from 'react'
import { Input, themeAttributes } from '@wrongform/ui'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { filterOperations, parseHttpReference } from './http-reference-data.js'
import type { HttpOperation, HttpReferenceData } from './http-reference-data.js'
import styles from './http-reference.module.css'

const messages = {
  en: {
    title: 'HTTP API reference', gallery: 'Component gallery', navigation: 'Documentation', download: 'Download OpenAPI', skip: 'Skip to operation',
    search: 'Search endpoints', placeholder: 'Method, path or operation', operations: 'Endpoints', results: 'endpoints',
    details: 'Operation details', auth: 'Authentication', parameters: 'Parameters', request: 'Request body',
    responses: 'Responses', required: 'Required', headers: 'Headers', schema: 'Schema',
    loading: 'Loading the API contract…', unavailable: 'The packaged OpenAPI document is unavailable.',
    empty: 'No endpoints match your search.', missing: 'The linked operation is unavailable in this API version.',
    authentication: { none: 'No shared identity check', optional: 'Management identity optional', required: 'Management identity required', platform: 'Platform administrator with verified MFA' },
  },
  tr: {
    title: 'HTTP API referansı', gallery: 'Bileşen galerisi', navigation: 'Dokümantasyon', download: 'OpenAPI belgesini indir', skip: 'İşlem ayrıntısına geç',
    search: 'Uç noktaları ara', placeholder: 'Yöntem, yol veya işlem', operations: 'Uç noktalar', results: 'uç nokta',
    details: 'İşlem ayrıntıları', auth: 'Kimlik doğrulama', parameters: 'Parametreler', request: 'İstek gövdesi',
    responses: 'Yanıtlar', required: 'Zorunlu', headers: 'Başlıklar', schema: 'Şema',
    loading: 'API sözleşmesi yükleniyor…', unavailable: 'Paketlenmiş OpenAPI belgesi bulunamadı.',
    empty: 'Aramanızla eşleşen uç nokta yok.', missing: 'Bağlantıdaki işlem bu API sürümünde bulunamadı.',
    authentication: { none: 'Ortak kimlik kontrolü yok', optional: 'Yönetim kimliği isteğe bağlı', required: 'Yönetim kimliği gerekli', platform: 'MFA doğrulamalı platform yöneticisi' },
  },
} as const

type Messages = (typeof messages)[keyof typeof messages]
type Media = NonNullable<HttpOperation['requestBody']>['content']

function JsonSchema({ schema }: { readonly schema: unknown }) {
  return <pre className={styles.schema}><code>{JSON.stringify(schema, null, 2)}</code></pre>
}

function MediaTypes({ content, messages: t }: { readonly content: Media; readonly messages: Messages }) {
  return <div className={styles.media}>{Object.entries(content).map(([type, { schema }]) => (
    schema === undefined ? <code key={type}>{type}</code> : (
      <details key={type} className={styles.disclosure}>
        <summary><code>{type}</code><span>{t.schema}</span></summary>
        <JsonSchema schema={schema} />
      </details>
    )
  ))}</div>
}

function OperationDetails({ operation, messages: t }: { readonly operation: HttpOperation; readonly messages: Messages }) {
  return (
    <article id={operation.id} className={styles.detail} aria-labelledby="operation-title">
      <header className={styles.detailHeader}>
        <div className={styles.endpoint}><code className={styles.method} data-method={operation.method}>{operation.method}</code><code>{operation.path}</code></div>
        <h2 id="operation-title">{operation.summary}</h2>
        <code className={styles.operationId}>{operation.id}</code>
        <dl className={styles.auth}><div><dt>{t.auth}</dt><dd>{t.authentication[operation.authentication]}</dd></div></dl>
      </header>
      {operation.parameters.length > 0 && <section className={styles.section} aria-labelledby="parameters-title">
        <h3 id="parameters-title">{t.parameters}</h3>
        {operation.parameters.map(parameter => (
          <details className={styles.disclosure} key={`${parameter.in}:${parameter.name}`}>
            <summary><code>{parameter.name}</code><span>{parameter.in}{parameter.required ? ` · ${t.required}` : ''}</span></summary>
            <JsonSchema schema={parameter.schema} />
          </details>
        ))}
      </section>}
      {operation.requestBody && <section className={styles.section} aria-labelledby="request-title">
        <h3 id="request-title">{t.request}</h3>
        {operation.requestBody.required && <span className={styles.muted}>{t.required}</span>}
        <MediaTypes content={operation.requestBody.content} messages={t} />
      </section>}
      <section className={styles.section} aria-labelledby="responses-title">
        <h3 id="responses-title">{t.responses}</h3>
        {Object.entries(operation.responses).map(([status, response]) => <div key={status} className={styles.response}>
          <p><code>{status}</code> {response.description}</p>
          {response.content && <MediaTypes content={response.content} messages={t} />}
          {response.headers && <details className={styles.disclosure}><summary>{t.headers}</summary><JsonSchema schema={response.headers} /></details>}
        </div>)}
      </section>
    </article>
  )
}

export function HttpReference() {
  const [locale] = useState<keyof typeof messages>(() => new URLSearchParams(location.search).get('lang') === 'tr' ? 'tr' : 'en')
  const [hash, setHash] = useState(() => location.hash.slice(1))
  const [search, setSearch] = useState('')
  const [data, setData] = useState<HttpReferenceData>()
  const [unavailable, setUnavailable] = useState(false)
  const t = messages[locale]
  useEffect(() => {
    document.documentElement.lang = locale
    document.title = `WrongForm · ${t.title}`
    function updateHash() { setHash(location.hash.slice(1)) }
    window.addEventListener('hashchange', updateHash)
    const request = new AbortController()
    async function load() {
      const response = await fetch('./openapi.json', { signal: request.signal })
      if (!response.ok) throw new Error('OpenAPI download failed')
      const raw: unknown = await response.json()
      const reference = parseHttpReference(raw)
      if (!request.signal.aborted) setData(reference)
    }
    void load().catch(() => { if (!request.signal.aborted) setUnavailable(true) })
    return () => {
      request.abort()
      window.removeEventListener('hashchange', updateHash)
    }
  }, [locale, t.title])
  const filtered = useMemo(() => data ? filterOperations(data.operations, search) : [], [data, search])
  const active = hash ? data?.operations.find(operation => operation.id === hash) : filtered[0]
  const selectedId = active?.id
  useEffect(() => {
    if (hash === selectedId && matchMedia('(max-width: 46rem)').matches) {
      document.getElementById(hash)?.scrollIntoView({ block: 'start' })
    }
  }, [hash, selectedId])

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
            <div className={styles.languages}>
              <a href={`?lang=en${selectedId && hash ? `#${selectedId}` : ''}`} lang="en" aria-current={locale === 'en' ? 'true' : undefined}>EN</a>
              <a href={`?lang=tr${selectedId && hash ? `#${selectedId}` : ''}`} lang="tr" aria-current={locale === 'tr' ? 'true' : undefined}>TR</a>
            </div>
          </nav>
        </div>
      </header>
      <div className={styles.container}>
        <header className={styles.pageHeader}>
          <div><h1>{t.title}</h1>{data && <p>OpenAPI {data.openapi} · v{data.version}</p>}</div>
          {data && <a className={styles.download} href="./openapi.json" download>{t.download}</a>}
        </header>
        {data ? <div className={styles.layout}>
          <aside className={styles.sidebar}>
            <label htmlFor="reference-search">{t.search}</label>
            <Input id="reference-search" type="search" value={search} placeholder={t.placeholder} onChange={event => setSearch(event.currentTarget.value)} />
            <p className={styles.resultCount} role="status">{filtered.length} {t.results}</p>
            <nav aria-label={t.operations} className={styles.endpointList}>
              {filtered.map(operation => <a key={operation.id} href={`#${operation.id}`} aria-current={operation.id === selectedId ? 'location' : undefined}>
                <code className={styles.method} data-method={operation.method}>{operation.method}</code>
                <span className={styles.endpointLabel}><span>{operation.summary}</span><code>{operation.path}</code></span>
              </a>)}
            </nav>
          </aside>
          <main className={styles.main} id="reference-main" tabIndex={-1} aria-label={t.details}>
            {active ? <OperationDetails operation={active} messages={t} /> : <p>{hash ? t.missing : t.empty}</p>}
          </main>
        </div> : <main id="reference-main" tabIndex={-1}><p role="status">{unavailable ? t.unavailable : t.loading}</p></main>}
      </div>
    </div>
  )
}
