import type { NodeState, ValuePath } from '@wrongform/engine'
import { repeatPropsSchema } from '@wrongform/schema'
import type { NodeId, RepeatNode } from '@wrongform/schema'
import { AddIcon, Button, ChevronDownIcon, IconButton, Table, TrashIcon } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import { useRef } from 'react'
import type { ReactNode } from 'react'
import type { FormViewProps } from './form-view.js'
import styles from './renderer.module.css'

interface RepeatRow {
  readonly key: number | string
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
  const group = useRef<HTMLFieldSetElement>(null)
  const props = repeatPropsSchema.safeParse(node.props).data
  const edit = props && mode === 'fill' && state.enabled && !state.readonly && props.count === undefined
  const canRemove = edit && count > props.min
  const canMove = edit && count > 1
  const keys = mode === 'design' ? [] : engine.getRepeatItemKeys(parent)
  const rows = Array.from({ length: count }, (_, index): RepeatRow => {
    const path = [...parent, index]
    return { key: keys[index] ?? `design-${index}`, index, path, label: (props?.itemLabel && engine.interpolate(props.itemLabel, path))
      || t('form.repeatItem', { number: index + 1 }) }
  })
  const inRange = (index: number) => index >= 0 && index < count
  function move(row: RepeatRow, direction: -1 | 1) {
    const to = row.index + direction
    if (!engine.moveRepeatItem(parent, row.index, to).values.length) return
    const focus = inRange(to + direction) ? direction : -direction
    requestAnimationFrame(() => group.current?.querySelector<HTMLButtonElement>(
      `[data-repeat-key="${CSS.escape(String(row.key))}"][data-repeat-direction="${focus}"]`,
    )?.focus())
  }
  const actions = (row: RepeatRow) => <div className={styles.repeatControls}>
    {canMove && ([-1, 1] as const).map(direction => <IconButton key={direction}
      label={t(direction < 0 ? 'form.repeatMoveUp' : 'form.repeatMoveDown', { label: row.label })}
      disabled={!inRange(row.index + direction)} onClick={() => move(row, direction)}
      data-repeat-key={row.key} data-repeat-direction={direction}>
      <ChevronDownIcon width={16} height={16} className={direction < 0 ? styles.upArrow : undefined} />
    </IconButton>)}
    {canRemove && <IconButton label={t('form.repeatRemove', { label: row.label })}
      onClick={() => engine.removeRepeatItem(parent, row.index)}><TrashIcon width={16} height={16} /></IconButton>}
  </div>
  const columns: TableColumn<RepeatRow>[] = [
    { id: 'item', header: t('form.repeatRow'), rowHeader: true, cell: row => row.label },
    ...node.children.map(id => {
      const child = schema.nodes[id]
      const label = child?.label && engine.interpolate(child.label, parent.slice(0, -1))
      return { id, header: label || (child?.kind === 'field' ? child.key : t('form.group')),
        cell: (row: RepeatRow) => renderNodes(row.path, [id]) }
    }),
  ]
  if (canRemove || canMove) columns.push({ id: 'actions', header: t('form.repeatActions'), cell: actions })

  return <fieldset ref={group} className={styles.group} disabled={mode !== 'design' && !state.enabled}>
    {title && <legend>{title}</legend>}
    {description && <p>{description}</p>}
    {mode === 'design' && !node.children.length && <p className={styles.emptySection}>{t('form.emptyRepeat')}</p>}
    {props?.display === 'table' && mode !== 'design'
      ? <Table label={title || t('form.repeatGroup')} rows={rows} columns={columns} getRowKey={row => row.key} />
      : rows.map(row => <fieldset className={styles.repeatItem} key={row.key}>
        <legend>{row.label}</legend>
        {renderNodes(row.path, node.children)}
        {(canRemove || canMove) && actions(row)}
      </fieldset>)}
    {edit && count < props.max && <Button className={styles.repeatAction} variant="secondary" onClick={() => engine.addRepeatItem(parent)}>
      <AddIcon width={16} height={16} />{(props.addLabel && engine.interpolate(props.addLabel, parent.slice(0, -1))) || t('form.repeatAdd')}
    </Button>}
    {mode === 'design' && options.design?.renderContainerEnd?.(node)}
  </fieldset>
}
