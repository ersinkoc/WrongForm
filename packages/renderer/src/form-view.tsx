import type { FormEngine } from '@wrongform/engine'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import type { FormSchema, PageId } from '@wrongform/schema'
import { useMemo, useSyncExternalStore } from 'react'
import type { FormDesignOptions } from './design/node-frame.js'
import { PageView } from './page-view.js'
import type { ClientFieldRegistry } from './registry-client.js'
import styles from './renderer.module.css'

export interface FormViewProps extends Pick<FieldRendererProps<unknown, unknown>, 'mode' | 'locale' | 't' | 'uploads' | 'dataSource'> {
  readonly schema: FormSchema
  readonly engine: FormEngine
  readonly registry: ClientFieldRegistry
  readonly pageId?: PageId
  readonly dir?: 'ltr' | 'rtl'
  readonly design?: FormDesignOptions
}

function useEngineSnapshot(engine: FormEngine) {
  const store = useMemo(() => {
    let snapshot = engine.getState()
    return {
      subscribe(notify: () => void) {
        const sync = () => {
          snapshot = engine.getState()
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
  const { dir, engine, locale, mode, pageId, schema } = props
  const snapshot = useEngineSnapshot(engine)
  const visible = schema.pages.filter(page => mode === 'design' || snapshot.pages.get(page.id)?.visible)
  const pages = pageId === undefined
    ? (mode === 'fill' && schema.settings.mode === 'wizard' ? visible.slice(0, 1) : visible)
    : visible.filter(page => page.id === pageId)

  return <div dir={dir} lang={locale} className={styles.form}>
    {pages.map(page => <PageView key={page.id} page={page} options={props} snapshot={snapshot} />)}
  </div>
}
