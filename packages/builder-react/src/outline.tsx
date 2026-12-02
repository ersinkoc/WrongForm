import type { FormSchema, Node, NodeId, SelectionMode } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { FileIcon, LayersIcon } from '@wrongform/ui'
import type { ReactNode } from 'react'
import { acceptsNodeDrop, ContainerDropZone, NodeDragCard, outlineDropId, outlineSectionDropId } from './canvas.js'
import styles from './builder.module.css'

export interface OutlineEntry { readonly node: Node; readonly depth: number }

interface OutlineProps {
  readonly schema: FormSchema
  readonly page: FormSchema['pages'][number] | undefined
  readonly selected: ReadonlySet<NodeId>
  readonly label: (node: Node) => string
  readonly pick: (id: NodeId, selection: SelectionMode) => void
  readonly drag: boolean
  readonly t: FormViewProps['t']
}

export function Outline({ schema, page, selected, label, pick, drag, t }: OutlineProps) {
  if (!page?.children.length) return <p className={styles.hint}>{t('builder.emptyOutline')}</p>

  function list(ids: readonly NodeId[], depth: number) {
    return <ul role="list" className={styles.items} data-outline-indent={depth > 0 && depth <= 4 || undefined}>
      {ids.map(id => {
        const node = schema.nodes[id]
        if (!node) return null
        const title = label(node)
        const group = 'children' in node
        const row = (handle?: ReactNode) => <div data-outline-node={id} className={styles.outlineRow}>
          <button type="button" className={styles.outlineItem} aria-pressed={selected.has(id)}
            onClick={event => pick(id, event.metaKey || event.ctrlKey ? 'toggle' : event.shiftKey ? 'add' : 'replace')}
            aria-keyshortcuts={drag ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}>
            {group ? <LayersIcon width={16} height={16} /> : <FileIcon width={16} height={16} />}
            <span>{title}</span>
          </button>
          {handle}
        </div>
        return <li key={id} className={styles.outlineBranch}>
          {drag ? <NodeDragCard id={outlineDropId(id)} withHandle label={t('builder.moveField', { field: title })}
            accept={source => acceptsNodeDrop(schema, { anchor: id }, source)}
            instructions={t('builder.moveInstructions')} frame={row} /> : row()}
          {group && !!node.children.length && list(node.children, depth + 1)}
          {drag && group && <ContainerDropZone id={outlineSectionDropId(id)}
            label={t('builder.dropInSection', { section: title })}
            accept={source => acceptsNodeDrop(schema, { container: { node: id } }, source)} />}
        </li>
      })}
    </ul>
  }

  return <>
    {list(page.children, 0)}
    {drag && <ContainerDropZone id={outlineDropId(page.id)} label={t('builder.dropOnPage')}
      accept={source => acceptsNodeDrop(schema, { container: { page: page.id } }, source)} />}
  </>
}
