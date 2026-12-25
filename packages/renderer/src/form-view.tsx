import type { ChangeSet, FormEngine, FormIssue, FormState, NodeState, ValuePath } from '@wrongform/engine'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import type { FieldNode, FormSchema, PageId } from '@wrongform/schema'
import { useMemo, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { FormDesignOptions } from './design/node-frame.js'
import { PageView } from './page-view.js'
import type { ClientFieldRegistry } from './registry-client.js'
import styles from './renderer.module.css'

export type LoadFormMedia = (fileId: string, signal: AbortSignal) => Promise<Blob>

export interface FormViewProps extends Pick<FieldRendererProps<unknown, unknown>, 'mode' | 'locale' | 't' | 'uploads' | 'map'> {
  readonly submissionIssues?: readonly FormIssue[]
  readonly loadMedia?: LoadFormMedia
  /** Shows the fields that respondents do not see, for people who review a response. */
  readonly revealHidden?: boolean
  readonly uploadsForField?: (path: ValuePath) => FieldRendererProps<unknown, unknown>['uploads']
  readonly searchDatasetOptions?: (path: ValuePath, query: string) => void
  readonly dataSource: (id: string, params: Record<string, unknown>, path: ValuePath) => ReturnType<FieldRendererProps<unknown, unknown>['dataSource']>
  readonly schema: FormSchema
  readonly engine: FormEngine
  readonly registry: ClientFieldRegistry
  readonly pageId?: PageId
  readonly pageIds?: readonly PageId[]
  readonly dir?: 'ltr' | 'rtl'
  readonly design?: FormDesignOptions
  readonly observeFieldFocus?: (change: {
    readonly node: FieldNode
    readonly pageId: PageId
    readonly element: HTMLElement
    readonly focused: boolean
    readonly hadError: boolean
  }) => void
  readonly renderFieldEnd?: (field: {
    readonly node: FieldNode
    readonly value: NodeState['value']
    readonly path: ValuePath
    readonly inputId: string
  }) => ReactNode
}

function preserveNodeStates(previous: FormState, current: FormState, changes: ChangeSet): FormState {
  const updated = new Set(changes.nodes)
  const nodes = new Map(current.nodes)
  for (const [id, state] of previous.nodes) {
    if (nodes.has(id) && !updated.has(id)) nodes.set(id, state)
  }
  return { ...current, nodes }
}

export function useEngineSnapshot(engine: FormEngine) {
  const store = useMemo(() => {
    let snapshot = engine.getState()
    return {
      subscribe(notify: () => void) {
        const sync = (changes?: ChangeSet) => {
          const current = engine.getState()
          snapshot = changes ? preserveNodeStates(snapshot, current, changes) : current
          notify()
        }
        const unsubscribe = engine.subscribe(sync)
        sync()
        return unsubscribe
      },
      getSnapshot: () => snapshot,
    }
  }, [engine])
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

export function FormView(props: FormViewProps) {
  const { dir, engine, locale, mode, pageId, pageIds, schema } = props
  const snapshot = useEngineSnapshot(engine)
  const visible = schema.pages.filter(page => mode === 'design' || snapshot.pages.get(page.id)?.visible)
  const pages = pageIds ? pageIds.flatMap(id => visible.filter(page => page.id === id)) : pageId === undefined
    ? (mode === 'fill' && schema.settings.mode === 'wizard' ? visible.slice(0, 1) : visible)
    : visible.filter(page => page.id === pageId)

  return <div dir={dir} lang={locale} className={styles.form}>
    {pages.map(page => <PageView key={page.id} page={page} options={props} snapshot={snapshot} />)}
  </div>
}
