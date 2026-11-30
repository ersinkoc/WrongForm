import { v } from '@oxog/vld'
import { Button, Card, EmptyState } from '@wrongform/ui'
import type { Revision, Workspace } from '@wrongform/sdk'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import app from '../../app.module.css'
import { ChoiceField, collectPages, RecordDetails, RemoveAction, SettingsDialog, SettingsForm, TextField } from './settings-form.js'
import styles from './settings.module.css'
import { WorkspaceGrants } from './workspace-grants.js'
import { PageHeading } from '../../page-heading.js'

const workspaceForm = v.strictObject({ name: v.string().trim().min(1).max(160), parentId: v.string() })

function availableParents(workspaces: readonly Workspace[], id?: string) {
  if (!id) return workspaces
  const children = new Map<string | null, string[]>()
  for (const item of workspaces) {
    const siblings = children.get(item.parentId) ?? []
    siblings.push(item.id)
    children.set(item.parentId, siblings)
  }
  const excluded = new Set<string>()
  const pending = [id]
  let current: string | undefined
  while ((current = pending.pop()) !== undefined) {
    if (excluded.has(current)) continue
    excluded.add(current)
    pending.push(...children.get(current) ?? [])
  }
  return workspaces.filter(workspace => !excluded.has(workspace.id))
}

function WorkspaceForm({ item, workspaces, complete }: {
  readonly item?: Revision<Workspace>; readonly workspaces: readonly Workspace[]; readonly complete: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const workspace = item?.value
  const root = workspace?.parentId === null
  const parents = availableParents(workspaces, workspace?.id).map(parent => ({ value: parent.id, label: parent.name }))
  return <>
    <SettingsForm initial={{ name: workspace?.name ?? '', parentId: workspace?.parentId ?? (root ? '' : parents[0]?.value ?? '') }}
      schema={workspaceForm.refine(input => root || parents.some(parent => parent.value === input.parentId), 'Choose an existing parent.')} save={async ({ name, parentId }, key) => {
        if (item) await client.updateWorkspace(item.value.id, { name, ...(!root && { parentId }) }, item.etag)
        else await client.createWorkspace({ name, parentId }, key)
        complete()
      }}>
      {form => <>
        <TextField form={form} name="name" label={t('settings.name')} required />
        {root ? <p>{t('workspace.root')}</p> : <ChoiceField form={form} name="parentId" label={t('workspace.parent')} options={parents} />}
      </>}
    </SettingsForm>
    {item && !root && <RemoveAction label={t('settings.archive')} remove={async () => { await client.archiveWorkspace(item.value.id, item.etag); complete() }} />}
  </>
}

type Selection = 'new' | { readonly kind: 'edit' | 'grants'; readonly item: Workspace } | null

function WorkspaceTree({ workspaces, select }: { readonly workspaces: readonly Workspace[]; readonly select: (selection: Selection) => void }) {
  const { t } = useMessages()
  const children = new Map<string | null, Workspace[]>()
  for (const item of workspaces) {
    const siblings = children.get(item.parentId) ?? []
    siblings.push(item)
    children.set(item.parentId, siblings)
  }
  function branch(parent: string | null, ancestors: ReadonlySet<string>) {
    const items = children.get(parent)?.filter(item => !ancestors.has(item.id)) ?? []
    if (!items.length) return null
    return <ul className={styles.workspaceTree}>{items.map(item => <li key={item.id}>
      <div className={styles.workspaceNode}>
        <strong>{item.name}</strong>
        <div className={styles.rowActions}>
          <Button variant="secondary" aria-label={`${t('settings.edit')} ${item.name}`} onClick={() => select({ kind: 'edit', item })}>{t('settings.edit')}</Button>
          <Button variant="ghost" aria-label={`${t('workspace.grants')} ${item.name}`} onClick={() => select({ kind: 'grants', item })}>{t('workspace.grants')}</Button>
        </div>
      </div>
      {branch(item.id, new Set([...ancestors, item.id]))}
    </li>)}</ul>
  }
  return branch(null, new Set()) ?? <EmptyState title={t('workspace.empty')} />
}

export default function Workspaces() {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => collectPages(client.workspaces, signal), [client])
  const [data, refresh] = useResource(load)
  const [selection, select] = useState<Selection>(null)
  const complete = () => { select(null); refresh() }
  return <>
    <div className={app.pageHeading}><PageHeading>{t('navigation.workspaces')}</PageHeading>
      {data.kind === 'ready' && data.value.length > 0 && <Button onClick={() => select('new')}>{t('workspace.new')}</Button>}
    </div>
    {data.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {data.kind === 'error' && <><RequestError error={data.error} /><Button onClick={refresh}>{t('app.retry')}</Button></>}
    {data.kind === 'ready' && <>
      <Card className={styles.settingsCard}><WorkspaceTree workspaces={data.value} select={select} /></Card>
      {selection === 'new' && <SettingsDialog title={t('workspace.new')} close={() => select(null)}>
        <WorkspaceForm workspaces={data.value} complete={complete} />
      </SettingsDialog>}
      {selection && selection !== 'new' && (selection.kind === 'edit'
        ? <SettingsDialog title={selection.item.name} close={() => select(null)}>
          <RecordDetails id={selection.item.id} load={client.workspace}>
            {item => <WorkspaceForm item={item} workspaces={data.value} complete={complete} />}
          </RecordDetails>
        </SettingsDialog> : <WorkspaceGrants key={selection.item.id} workspace={selection.item} close={() => select(null)} />)}
    </>}
  </>
}
