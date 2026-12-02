import type { ContainerNode, FormSchemaDiff, Node, NodeId } from '@wrongform/schema'
import { Badge, CommentIcon, FileIcon, IconButton, UsersIcon } from '@wrongform/ui'
import type { ReactNode } from 'react'
import type { FormViewProps } from '../form-view.js'
import styles from '../renderer.module.css'

export interface FormDesignOptions {
  readonly selected?: ReadonlySet<NodeId>
  readonly referenced?: NodeId
  readonly ghosts?: ReadonlySet<NodeId>
  readonly ghostChanges?: ReadonlyMap<NodeId, FormSchemaDiff['nodes'][number]['kind']>
  readonly comments?: ReadonlyMap<NodeId, number>
  readonly onComments?: (nodeId: NodeId) => void
  readonly presence?: ReadonlyMap<NodeId, readonly string[]>
  readonly renderHandles?: (node: Node) => ReactNode
  readonly layoutFor?: (node: Node) => Node['layout'] | undefined
  readonly renderFrame?: (node: Node, frame: (moveHandle?: ReactNode) => ReactNode) => ReactNode
  readonly renderContainerEnd?: (node: ContainerNode) => ReactNode
  readonly onSelect?: (nodeId: NodeId, mode: 'replace' | 'add' | 'toggle') => void
}

export function DesignNodeFrame({ node, visible, children, options, moveHandle }: {
  readonly node: Node
  readonly visible: boolean
  readonly children: ReactNode
  readonly options: FormViewProps
  readonly moveHandle?: ReactNode
}) {
  const { design, engine, t } = options
  const { id } = node
  const selection = design?.selected?.has(id) ?? false
  const change = design?.ghostChanges?.get(id)
  const ghost = change ?? (design?.ghosts?.has(id) || undefined)
  const commentCount = design?.comments?.get(id) ?? 0
  const presence = design?.presence?.get(id) ?? []
  const handles = design?.renderHandles?.(node)
  const rules = Object.values(node.logic ?? {}).some(value => typeof value === 'string')
  const label = (node.label && engine.interpolate(node.label)) || (node.kind === 'field' ? node.key : t('form.group'))
  const selectable = Boolean(design?.onSelect)
  const compactTools = (selectable || Boolean(moveHandle)) && !handles && !change && visible && !rules && !commentCount && !presence.length

  return <div className={styles.designNode} data-selected={selection || undefined} data-ghost={ghost}
    data-referenced={design?.referenced === id ? '' : undefined}
    data-present={presence.length > 0 || undefined} data-node-id={id} data-selectable={selectable || undefined}
    data-compact-tools={compactTools || undefined} data-move-handle={moveHandle ? true : undefined} onClick={selectable ? event => {
      const target = event.target
      if (!(target instanceof Element) || target.closest('[data-node-id]') !== event.currentTarget || target.closest('button, a, input, textarea, select')) return
      design?.onSelect?.(id, event.metaKey || event.ctrlKey ? 'toggle' : event.shiftKey ? 'add' : 'replace')
    } : undefined}>
    {(design?.onSelect || moveHandle || handles || change || !visible || rules || commentCount > 0 || presence.length > 0) && <div className={styles.designTools}>
      {moveHandle}
      {design?.onSelect && <IconButton label={t('form.designSelect', { label })} aria-pressed={selection}
        onClick={event => design.onSelect?.(id, event.metaKey || event.ctrlKey ? 'toggle' : event.shiftKey ? 'add' : 'replace')}>
        <FileIcon width={16} height={16} />
      </IconButton>}
      {handles}
      {change && <Badge>{t(`form.designGhost.${change}`)}</Badge>}
      {!visible && <Badge>{t('form.designHidden')}</Badge>}
      {rules && <Badge>{t('form.designRules')}</Badge>}
      {commentCount > 0 && (design?.onComments ? <IconButton label={t('form.designComments', { count: commentCount })}
        onClick={() => design.onComments?.(id)}><CommentIcon width={16} height={16} />{commentCount}</IconButton>
        : <Badge>{t('form.designComments', { count: commentCount })}</Badge>)}
      {presence.length > 0 && <span className={styles.presence}>
        <UsersIcon width={16} height={16} />{presence.join(', ')}
      </span>}
    </div>}
    {children}
  </div>
}
