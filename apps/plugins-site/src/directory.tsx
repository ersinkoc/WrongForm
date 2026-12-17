import { ChevronEndIcon, Badge, Button, Card, Field, Input, LayersIcon, SearchIcon, Select, Tabs, themeAttributes } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import { catalogSchema } from './catalog.js'
import type { Catalog, CatalogEntry, RegistryCatalog, RegistryEntry } from './catalog.js'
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
    <ManifestDetails contributions={contributions} permissions={permissions} />
    <footer className={styles.cardFooter}>
      <span>v{version} · Kernel {engine}</span>
      <a href={sourceRoot + source} aria-label={`Source for ${english(title, name)}`}>Source <ChevronEndIcon width={15} height={15} /></a>
    </footer>
  </Card>
}

function ManifestDetails({ contributions, permissions }: Pick<CatalogEntry, 'contributions' | 'permissions'>) {
  return <>
    {!!contributions.length && <ul className={styles.chips} aria-label="Contributions">
      {contributions.map(value => <li key={value}>{kindLabel(value)}</li>)}
    </ul>}
    <details className={styles.permissions}>
      <summary>Manifest permissions <span>{permissions.length}</span></summary>
      {permissions.length ? <ul>{permissions.map(permission => <li key={permission}><code>{permission}</code></li>)}</ul>
        : <p>No permissions declared.</p>}
    </details>
  </>
}

const provenanceLabels = {
  verified: 'Provenance verified', absent: 'No provenance', unverified: 'Provenance unverified',
} as const

function RegistryCard({ entry }: { readonly entry: RegistryEntry }) {
  const title = entry.manifest ? english(entry.manifest.title, entry.name) : entry.name
  return <Card role="article" className={styles.card}>
    <header className={styles.cardHeader}>
      <span className={styles.icon}><LayersIcon width={20} height={20} /></span>
      <Badge tone={entry.provenance === 'verified' ? 'success' : 'neutral'}>{provenanceLabels[entry.provenance]}</Badge>
    </header>
    <div><h2>{title}</h2><p className={styles.packageName}>{entry.name}</p></div>
    <p className={styles.description}>{entry.manifest ? english(entry.manifest.description, entry.description) : entry.description}</p>
    <p className={styles.description}>{entry.conformance === 'passed' ? 'Conformance passed'
      : entry.conformance === 'failed' ? 'Conformance failed' : 'Conformance not tested'}</p>
    {entry.manifest ? <ManifestDetails contributions={entry.manifest.contributions} permissions={entry.manifest.permissions} />
      : <p className={styles.description}>Distribution manifest unavailable.</p>}
    <footer className={styles.cardFooter}>
      <span>v{entry.version}{entry.manifest ? ' · Kernel ' + entry.manifest.engine : ''}</span>
      <a href={`https://www.npmjs.com/package/${entry.name}/v/${encodeURIComponent(entry.version)}`} aria-label={`npm release for ${entry.name}`}>
        npm release <ChevronEndIcon width={15} height={15} />
      </a>
    </footer>
  </Card>
}

function RegistryDirectory({ registry }: { readonly registry: RegistryCatalog | undefined }) {
  const [query, setQuery] = useState('')
  const [provenance, setProvenance] = useState('all')
  if (!registry || registry.state === 'unavailable') return <p role="status">The npm catalog is unavailable.</p>
  const words = query.toLowerCase().trim().split(/\s+/u).filter(Boolean)
  const entries = registry.items.filter(entry => {
    const metadata = entry.manifest
    const searchable = [entry.name, entry.description, metadata && english(metadata.title),
      ...(metadata?.contributions.map(kindLabel) ?? []), ...(metadata?.permissions ?? [])].join(' ').toLowerCase()
    return (provenance === 'all' || entry.provenance === provenance) && words.every(word => searchable.includes(word))
  })
  return <>
    {registry.state === 'partial' && <p role="status">The npm catalog contains partial results.</p>}
    {!registry.items.length ? <p>No npm releases currently carry the <code>wrongform-plugin</code> keyword.</p> : <>
      <div className={styles.filters}>
        <Field label="Search npm releases">{control => <Input {...control} type="search" value={query} onChange={event => setQuery(event.target.value)} />}</Field>
        <Field label="Provenance">{control => <Select triggerProps={control} value={provenance} onValueChange={setProvenance}
          options={[{ value: 'all', label: 'All outcomes' }, ...Object.entries(provenanceLabels).map(([value, label]) => ({ value, label }))]} />}</Field>
      </div>
      <p className={styles.count} role="status">{entries.length} {entries.length === 1 ? 'release' : 'releases'}</p>
      {entries.length ? <div className={styles.grid}>{entries.map(entry => <RegistryCard key={entry.name} entry={entry} />)}</div>
        : <div className={styles.empty}><p>No npm releases match your filters.</p>
          <Button variant="secondary" onClick={() => { setQuery(''); setProvenance('all') }}>Clear filters</Button></div>}
    </>}
  </>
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
          <p>Browse workspace conformance results and releases published on npm.</p>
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
      {catalog && <Tabs.Root defaultValue="workspace">
        <Tabs.List className={styles.tabs} aria-label="Plugin catalogs">
          <Tabs.Trigger value="workspace">Workspace</Tabs.Trigger>
          <Tabs.Trigger value="npm">npm releases</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="workspace">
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
        </Tabs.Content>
        <Tabs.Content value="npm"><RegistryDirectory registry={catalog.registry} /></Tabs.Content>
      </Tabs.Root>}
    </main>
  </div>
}
