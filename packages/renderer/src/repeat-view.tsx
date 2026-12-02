import type { NodeState, ValuePath } from '@wrongform/engine'
import { repeatPropsSchema } from '@wrongform/schema'
import type { NodeId, RepeatNode } from '@wrongform/schema'
import { AddIcon, Button, IconButton, Table, TrashIcon } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import type { ReactNode } from 'react'
import type { FormViewProps } from './form-view.js'
import styles from './renderer.module.css'

interface RepeatRow {
  readonly index: number
  readonly path: ValuePath
  readonly label: string
}

export function RepeatView({ node, state, parent, count, title, description, options, renderNodes }: {
  readonly node: RepeatNode
  readonly state: NodeState
  readonly parent: ValuePath
  readonly count: number
  readonly title?: string | undefined
  readonly description?: string | undefined
  readonly options: FormViewProps
  readonly renderNodes: (path: ValuePath, ids: readonly NodeId[]) => ReactNode
}) {
  const { engine, mode, schema, t } = options
  const props = repeatPropsSchema.safeParse(node.props).data
  const edit = props && mode === 'fill' && state.enabled && !state.readonly && props.count === undefined
  const canRemove = edit && count > props.min
  const rows = Array.from({ length: count }, (_, index): RepeatRow => {
    const path = [...parent, index]
    return { index, path, label: (props?.itemLabel && engine.interpolate(props.itemLabel, path))
      || t('form.repeatItem', { number: index + 1 }) }
  })
  const remove = (row: RepeatRow) => <IconButton label={t('form.repeatRemove', { label: row.label })}
    onClick={() => engine.removeRepeatItem(parent, row.index)}><TrashIcon width={16} height={16} /></IconButton>
  const columns: TableColumn<RepeatRow>[] = [
    { id: 'item', header: t('form.repeatRow'), rowHeader: true, cell: row => row.label },
    ...node.children.map(id => {
      const child = schema.nodes[id]
      const label = child?.label && engine.interpolate(child.label, parent.slice(0, -1))
      return { id, header: label || (child?.kind === 'field' ? child.key : t('form.group')),
        cell: (row: RepeatRow) => renderNodes(row.path, [id]) }
    }),
  ]
  if (canRemove) columns.push({ id: 'actions', header: t('form.repeatActions'), cell: remove })

  return <fieldset className={styles.group} disabled={mode !== 'design' && !state.enabled}>
    {title && <legend>{title}</legend>}
    {description && <p>{description}</p>}
    {mode === 'design' && !node.children.length && <p className={styles.emptySection}>{t('form.emptyRepeat')}</p>}
    {props?.display === 'table' && mode !== 'design'
      ? <Table label={title || t('form.repeatGroup')} rows={rows} columns={columns} getRowKey={row => row.index} />
      : rows.map(row => <fieldset className={styles.repeatItem} key={row.index}>
        <legend>{row.label}</legend>
        {renderNodes(row.path, node.children)}
        {canRemove && <div className={styles.repeatAction}>{remove(row)}</div>}
      </fieldset>)}
    {edit && count < props.max && <Button className={styles.repeatAction} variant="secondary" onClick={() => engine.addRepeatItem(parent)}>
      <AddIcon width={16} height={16} />{(props.addLabel && engine.interpolate(props.addLabel, parent.slice(0, -1))) || t('form.repeatAdd')}
    </Button>}
    {mode === 'design' && options.design?.renderContainerEnd?.(node)}
  </fieldset>
}
