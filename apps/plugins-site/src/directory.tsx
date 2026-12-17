import { ChevronEndIcon, Badge, Button, Card, Field, Input, LayersIcon, SearchIcon, Select, themeAttributes } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import { catalogSchema } from './catalog.js'
import type { Catalog, CatalogEntry } from './catalog.js'
import styles from './directory.module.css'

const sourceRoot = 'https://github.com/ersinkoc/WrongForm/tree/main/'
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
const kindLabels: Readonly<Record<string, string>> = {
  aiProviders: 'AI providers', aiTools: 'AI tools', authProviders: 'Authentication', inboxActions: 'Inbox actions',
  adminPages: 'Administration pages', builderPanels: 'Editor panels', dashboardWidgets: 'Dashboard widgets',
  fields: 'Form fields', locales: 'Country and language', pdfRenderers: 'PDF rendering', notifyChannels: 'Notifications',
  workflowSteps: 'Workflow steps',
}

function kindLabel(value: string) { return kindLabels[value] ?? value.replace(/([a-z])([A-Z])/gu, '$1 $2') }
function english(values: Readonly<Record<string, string>>, fallback = '') { return values.en || Object.values(values)[0] || fallback }

function PluginCard({ entry }: { readonly entry: CatalogEntry }) {
  const { title, name, description, version, compatible, engine, contributions, permissions, source } = entry
  return <Card role="article" className={styles.card}>
    <header className={styles.cardHeader}>
      <span className={styles.icon}><LayersIcon width={20} height={20} /></span>
      <Badge tone={compatible ? 'success' : 'danger'}>{compatible ? 'Conformance passed' : 'Conformance failed'}</Badge>
    </header>
    <div>
      <h2>{english(title, name)}</h2>
      <p className={styles.packageName}>{name}</p>
    </div>
    <p className={styles.description}>{english(description)}</p>
    {!!contributions.length && <ul className={styles.chips} aria-label="Contributions">
      {contributions.map(value => <li key={value}>{kindLabel(value)}</li>)}
    </ul>}
    <details className={styles.permissions}>
      <summary>Manifest permissions <span>{permissions.length}</span></summary>
      {permissions.length ? <ul>{permissions.map(permission => <li key={permission}><code>{permission}</code></li>)}</ul>
        : <p>No permissions declared.</p>}
    </details>
    <footer className={styles.cardFooter}>
      <span>v{version} · Kernel {engine}</span>
      <a href={sourceRoot + source} aria-label={`Source for ${english(title, name)}`}>Source <ChevronEndIcon width={15} height={15} /></a>
    </footer>
  </Card>
}

type Load = { readonly kind: 'loading' | 'error' } | { readonly kind: 'ready'; readonly catalog: Catalog }

export function Directory() {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState('all')
  const [status, setStatus] = useState('all')
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(new URL('plugin-catalog.json', document.baseURI), { signal: controller.signal, cache: 'no-cache' })
        if (!response.ok) throw new Error('Catalog response')
        const catalog = catalogSchema.parse(await response.json())
        if (!controller.signal.aborted) setLoad({ kind: 'ready', catalog })
      } catch {
        if (!controller.signal.aborted) setLoad({ kind: 'error' })
      }
    })()
    return () => controller.abort()
  }, [attempt])
  const catalog = load.kind === 'ready' ? load.catalog : undefined
  const packages = catalog?.items ?? []
  const kinds = [...new Set(packages.flatMap(entry => entry.contributions))].sort((a, b) => kindLabel(a).localeCompare(kindLabel(b), 'en'))
  const words = query.toLowerCase().trim().split(/\s+/u).filter(Boolean)
  const entries = packages.filter(entry => {
    const matchesKind = kind === 'all' || entry.contributions.includes(kind)
    const matchesStatus = status === 'all' || entry.compatible === (status === 'passed')
    const searchable = [entry.name, english(entry.title), english(entry.description), ...entry.contributions.map(kindLabel), ...entry.permissions].join(' ').toLowerCase()
    return matchesKind && matchesStatus && words.every(word => searchable.includes(word))
  })
  const passed = packages.filter(entry => entry.compatible).length
  return <div {...themeAttributes({ mode: 'light' })} className={styles.shell}>
    <header className={styles.brand}>
      <div className={styles.wrap}><LayersIcon width={22} height={22} /><strong>WrongForm</strong></div>
    </header>
    <main className={styles.wrap}>
      <section className={styles.hero}>
        <div>
          <h1>Plugin directory</h1>
          <p>Find workspace plugins by capability and see how their built packages conform to WrongForm.</p>
        </div>
        {catalog && <div className={styles.snapshot}>
          <Badge tone={passed === packages.length ? 'success' : 'danger'}>{passed} of {packages.length} passed</Badge>
          <span>Kernel {catalog.kernel}</span>
          <time dateTime={catalog.checkedAt}>{dateFormat.format(new Date(catalog.checkedAt))} UTC</time>
        </div>}
      </section>
      {load.kind === 'loading' && <p role="status">Loading plugins…</p>}
      {load.kind === 'error' && <div className={styles.empty}>
        <p role="alert">The plugin catalog could not be loaded.</p>
        <Button onClick={() => { setLoad({ kind: 'loading' }); setAttempt(value => value + 1) }}>Try again</Button>
      </div>}
      {catalog && <>
        <div className={styles.filters}>
          <Field label="Search plugins">{control => <div className={styles.search}>
            <SearchIcon width={18} height={18} />
            <Input {...control} type="search" value={query} onChange={event => setQuery(event.target.value)} />
          </div>}</Field>
          <Field label="Contribution">{control => <Select triggerProps={control} value={kind} onValueChange={setKind}
            options={[{ value: 'all', label: 'All contributions' }, ...kinds.map(value => ({ value, label: kindLabel(value) }))]} />}</Field>
          <Field label="Conformance">{control => <Select triggerProps={control} value={status} onValueChange={setStatus}
            options={[{ value: 'all', label: 'All outcomes' }, { value: 'passed', label: 'Passed' }, { value: 'failed', label: 'Failed' }]} />}</Field>
        </div>
        <p className={styles.count} role="status">{entries.length} {entries.length === 1 ? 'plugin' : 'plugins'}</p>
        {entries.length ? <div className={styles.grid}>{entries.map(entry => <PluginCard key={entry.name} entry={entry} />)}</div>
          : <div className={styles.empty}><p>No plugins match your filters.</p>
            <Button variant="secondary" onClick={() => { setQuery(''); setKind('all'); setStatus('all') }}>Clear filters</Button></div>}
      </>}
    </main>
  </div>
}
