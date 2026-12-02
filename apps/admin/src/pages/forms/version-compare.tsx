import type { FormSchemaDiff, FormVersionSummary } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, LayersIcon, Select, Tabs } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { collectPages, RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { VersionPreviews } from './version-previews.js'

const kindMessages = { added: 'forms.changeAdded', removed: 'forms.changeRemoved', changed: 'forms.changeEdited' } as const
const pathMessages = {
  key: 'forms.pathKey', label: 'forms.pathLabel', title: 'forms.pathLabel', description: 'forms.pathDescription',
  help: 'forms.pathHelp', props: 'forms.pathProperties', layout: 'builder.layout', logic: 'builder.logic',
  placeholder: 'builder.placeholder', settings: 'forms.changedSettings', validations: 'forms.pathValidation',
} satisfies Record<string, Message>

type View = 'changes' | 'preview'

type VersionLoad = (cursor?: string | null, signal?: AbortSignal) =>
Promise<{ items: FormVersionSummary[]; nextCursor: string | null }>

export function VersionCompare({ formId, load }: { readonly formId: string; readonly load: VersionLoad }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">
      <LayersIcon width={16} height={16} />{t('forms.compareVersions')}
    </Button></Dialog.Trigger>
    {open && <ComparePanel formId={formId} load={load} />}
  </Dialog.Root>
}

function ComparePanel({ formId, load }: { readonly formId: string; readonly load: VersionLoad }) {
  const { t } = useMessages()
  const loadVersions = useCallback((signal: AbortSignal) => collectPages(load, signal), [load])
  const [versions, retry] = useResource(loadVersions)
  const [view, setView] = useState<View>('changes')
  const width = view === 'preview' ? '[inline-size:min(74rem,calc(100%-2rem))]' : '[inline-size:min(40rem,calc(100%-2rem))]'
  return <Dialog.Content className={`grid gap-4 ${width}`}>
    <header className="grid gap-1">
      <Dialog.Title>{t('forms.compareVersions')}</Dialog.Title>
      <Dialog.Description>{t('forms.compareDescription')}</Dialog.Description>
    </header>
    {versions.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {versions.kind === 'error' && <div>
      <RequestError error={versions.error} />
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
    </div>}
    {versions.kind === 'ready' && <VersionChoices formId={formId} versions={versions.value} view={view} setView={setView} />}
    <footer className="flex justify-end">
      <Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close>
    </footer>
  </Dialog.Content>
}

function VersionChoices({ formId, versions, view, setView }: {
  readonly formId: string
  readonly versions: FormVersionSummary[]
  readonly view: View
  readonly setView: (view: View) => void
}) {
  const { t } = useMessages()
  const [before, setBefore] = useState(versions[1]?.id ?? '')
  const [after, setAfter] = useState(versions[0]?.id ?? '')
  if (versions.length < 2) {
    return <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-4 text-sm">
      {t('forms.needTwoVersions')}
    </p>
  }
  const options = versions.map(({ id, version }) => ({ value: id, label: t('forms.versionNumber', { version }) }))
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t('forms.compareBefore')}>{control => <Select triggerProps={control}
        options={options} value={before} onValueChange={setBefore} />}</Field>
      <Field label={t('forms.compareAfter')}>{control => <Select triggerProps={control}
        options={options} value={after} onValueChange={setAfter} />}</Field>
    </div>
    <Tabs.Root value={view} onValueChange={value => setView(value === 'preview' ? 'preview' : 'changes')} className="grid min-w-0 gap-3">
      <Tabs.List aria-label={t('forms.compareVersions')}>
        <Tabs.Trigger value="changes">{t('forms.versionChanges')}</Tabs.Trigger>
        <Tabs.Trigger value="preview">{t('forms.versionPreviews')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="changes"><VersionChanges key={`${before}/${after}`} formId={formId} before={before} after={after} /></Tabs.Content>
      <Tabs.Content value="preview"><VersionPreviews key={`${before}/${after}`} formId={formId} before={before} after={after} /></Tabs.Content>
    </Tabs.Root>
  </>
}

function VersionChanges({ formId, before, after }: { readonly formId: string; readonly before: string; readonly after: string }) {
  const { t, locale } = useMessages()
  const api = useApi()
  const load = useCallback((signal: AbortSignal) => api.formVersionDiff(formId, before, after, signal), [api, formId, before, after])
  const [result, retry] = useResource(load)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <div>
    <RequestError error={result.error} />
    <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
  </div>

  const { changes } = result.value
  if (!changes.nodes.length && !changes.pages.length && !changes.settings.length) {
    return <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-4 text-sm">{t('forms.noVersionChanges')}</p>
  }
  const label = (text: Record<string, string> | undefined, fallback: string) => {
    if (!text) return fallback
    const localized = Object.hasOwn(text, locale) ? text[locale] : undefined
    return localized?.trim() || Object.values(text).find(value => value.trim()) || fallback
  }
  return <div className="grid min-w-0 gap-4" aria-live="polite">
    {!!changes.nodes.length && <ChangeGroup title={t('forms.changedFields')}>
      {changes.nodes.map(node => <ChangeRow key={node.id} change={node} heading={label(node.label, node.key || node.id)} />)}
    </ChangeGroup>}
    {!!changes.pages.length && <ChangeGroup title={t('forms.changedPages')}>
      {changes.pages.map(page => <ChangeRow key={page.id} change={page}
        heading={label(page.label, t('forms.comparePage', { position: page.position }))} />)}
    </ChangeGroup>}
    {!!changes.settings.length && <ChangeGroup title={t('forms.changedSettings')}>
      <li className="min-w-0 p-3"><ChangePaths paths={changes.settings} /></li>
    </ChangeGroup>}
  </div>
}

function ChangeGroup({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return <section className="grid min-w-0 gap-2">
    <h3 className="m-0 text-sm font-semibold">{title}</h3>
    <ul className="m-0 grid min-w-0 list-none divide-y divide-(--wf-color-border) rounded-lg border border-(--wf-color-border) p-0">
      {children}
    </ul>
  </section>
}

function ChangeRow({ change, heading }: { readonly change: FormSchemaDiff['nodes'][number] | FormSchemaDiff['pages'][number]; readonly heading: string }) {
  const { t } = useMessages()
  const { kind, moved, paths } = change
  return <li className="grid min-w-0 gap-2 p-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <strong className="min-w-0 text-sm [overflow-wrap:anywhere]">{heading}</strong>
      <div className="flex flex-wrap gap-1.5">
        {(kind !== 'changed' || paths.length > 0) && <Badge tone={kind === 'added' ? 'success' : kind === 'removed' ? 'danger' : 'neutral'}>
          {t(kindMessages[kind])}
        </Badge>}
        {moved && <Badge>{t('forms.changeMoved')}</Badge>}
      </div>
    </div>
    {!!paths.length && <ChangePaths paths={paths} />}
  </li>
}

function ChangePaths({ paths }: { readonly paths: FormSchemaDiff['settings'] }) {
  const { t } = useMessages()
  return <ul className="m-0 flex min-w-0 list-none flex-wrap gap-1.5 p-0">
    {paths.map(path => {
      const [root, ...rest] = path
      const message = typeof root === 'string' && Object.hasOwn(pathMessages, root) ? pathMessages[root as keyof typeof pathMessages] : undefined
      return <li key={JSON.stringify(path)} className="rounded-md bg-(--wf-color-background) px-2 py-1 text-xs text-(--wf-color-muted) [overflow-wrap:anywhere]">
        {[message ? t(message) : root, ...rest.map(segment => typeof segment === 'number' ? segment + 1 : segment)].join(' · ')}
      </li>
    })}
  </ul>
}
