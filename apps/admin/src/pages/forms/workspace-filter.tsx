import type { ReadableFormWorkspace } from '@wrongform/sdk'
import { Button, Field, LayersIcon, Select } from '@wrongform/ui'
import { useCallback, useMemo } from 'react'
import { collectPages, RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import styles from './list.module.css'

const all = 'all'

function tree(workspaces: readonly ReadableFormWorkspace[], locale: string) {
  const known = new Set(workspaces.map(workspace => workspace.id))
  const children = new Map<string | null, ReadableFormWorkspace[]>()
  for (const workspace of workspaces.toSorted((a, b) => a.name.localeCompare(b.name, locale))) {
    const parent = workspace.parentId !== null && known.has(workspace.parentId) ? workspace.parentId : null
    const siblings = children.get(parent)
    if (siblings) siblings.push(workspace)
    else children.set(parent, [workspace])
  }
  const items: { readonly workspace: ReadableFormWorkspace; readonly depth: number; readonly path: string }[] = []
  const seen = new Set<string>()
  function visit(parent: string | null, ancestors: readonly string[], depth: number) {
    for (const workspace of children.get(parent) ?? []) {
      if (seen.has(workspace.id)) continue
      seen.add(workspace.id)
      const path = [...ancestors, workspace.name]
      items.push({ workspace, depth, path: path.join(' › ') })
      visit(workspace.id, path, depth + 1)
    }
  }
  visit(null, [], 0)
  return items
}

export function FormWorkspaceFilter({ value, select }: { readonly value: string; readonly select: (id: string) => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => collectPages(client.readableFormWorkspaces, signal), [client])
  const [result, retry] = useResource(load)
  const items = useMemo(() => result.kind === 'ready' ? tree(result.value, locale) : [], [result, locale])
  if (result.kind === 'error') return <div className={styles.workspaceFilter}>
    <RequestError error={result.error} /><Button type="button" variant="secondary" onClick={retry}>{t('app.retry')}</Button>
  </div>
  if (result.kind === 'ready' && value && !items.some(({ workspace }) => workspace.id === value)) {
    return <div className={styles.workspaceFilter}>
      <Button type="button" variant="secondary" onClick={() => select('')}>{t('forms.workspaceAll')}</Button>
    </div>
  }
  if (items.length < 2) return null
  const choose = (id: string) => select(id === all ? '' : id)
  const options = [{ value: all, label: t('forms.workspaceAll') }, ...items.map(({ workspace, path }) => ({ value: workspace.id, label: path }))]
  const active = value || all
  return <div className={styles.workspaceFilter}>
    <nav aria-label={t('forms.workspaceNavigation')} className={styles.workspaceTree}>
      <p className="m-0 px-2.5 py-2 text-sm font-medium">{t('forms.workspaceHeading')}</p>
      <ul className="m-0 grid max-h-96 list-none gap-1 overflow-y-auto p-0.5">
        <li><button type="button" className={styles.workspaceChoice} aria-pressed={active === all} onClick={() => choose(all)}>
          <LayersIcon width={16} height={16} className="shrink-0" aria-hidden="true" />{t('forms.workspaceAll')}
        </button></li>
        {items.map(({ workspace, depth, path }) => <li key={workspace.id} className="min-w-0">
          <button type="button" className={styles.workspaceChoice} aria-pressed={active === workspace.id} aria-description={depth > 0 ? path : undefined}
            onClick={() => choose(workspace.id)} style={{ paddingInlineStart: `${0.625 + Math.min(depth, 4) * 0.75}rem` }}>
            <LayersIcon width={15} height={15} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{workspace.name}</span>
          </button>
        </li>)}
      </ul>
    </nav>
    <div className={styles.workspacePicker}>
      <Field label={t('forms.workspaceFilter')}>
        {control => <Select triggerProps={control} value={active} options={options} onValueChange={choose} />}
      </Field>
    </div>
  </div>
}
