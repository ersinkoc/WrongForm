import type { NodeState, ValuePath } from '@wrongform/engine'
import { repeatPropsSchema } from '@wrongform/schema'
import type { NodeId, RepeatNode } from '@wrongform/schema'
import { AddIcon, Button, ChevronDownIcon, IconButton, Table, TrashIcon } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import { memo, useLayoutEffect, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import type { FormViewProps } from './form-view.js'
import styles from './renderer.module.css'

interface RepeatRow {
  readonly key: number | string
  readonly index: number
  readonly path: ValuePath
  readonly label: string
}

const RepeatControls = memo(function RepeatControls({ rowKey, index, label, count, canMove, canRemove, t }: {
  readonly rowKey: RepeatRow['key']
  readonly index: number
  readonly label: string
  readonly count: number
  readonly canMove: boolean
  readonly canRemove: boolean
  readonly t: FormViewProps['t']
}) {
  return <div className={styles.repeatControls}>
    {canMove && ([-1, 1] as const).map(direction => <IconButton key={direction}
      label={t(direction < 0 ? 'form.repeatMoveUp' : 'form.repeatMoveDown', { label })}
      disabled={index + direction < 0 || index + direction >= count}
      data-repeat-key={rowKey} data-repeat-index={index} data-repeat-direction={direction}>
      <ChevronDownIcon width={16} height={16} className={direction < 0 ? styles.upArrow : undefined} />
    </IconButton>)}
    {canRemove && <IconButton label={t('form.repeatRemove', { label })} data-repeat-key={rowKey} data-repeat-index={index}>
      <TrashIcon width={16} height={16} />
    </IconButton>}
  </div>
})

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
  const pendingFocus = useRef<{ key: RepeatRow['key']; direction: number }>(null)
  useLayoutEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    group.current?.querySelector<HTMLButtonElement>(
      `[data-repeat-key="${CSS.escape(String(target.key))}"][data-repeat-direction="${target.direction}"]`,
    )?.focus()
  })
  const props = repeatPropsSchema.safeParse(node.props).data
  const edit = props !== undefined && mode === 'fill' && state.enabled && !state.readonly && props.count === undefined
  const canRemove = edit && count > props.min
  const canMove = edit && count > 1
  const keys = mode === 'design' ? [] : engine.getRepeatItemKeys(parent)
  const rows = Array.from({ length: count }, (_, index): RepeatRow => {
    const path = [...parent, index]
    return { key: keys[index] ?? `design-${index}`, index, path, label: (props?.itemLabel && engine.interpolate(props.itemLabel, path))
      || t('form.repeatItem', { number: index + 1 }) }
  })
  const inRange = (index: number) => index >= 0 && index < count
  function actOnRow(event: MouseEvent<HTMLFieldSetElement>) {
    if (!(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('button[data-repeat-index]')
    if (!button || button.closest('[data-repeat-group]') !== event.currentTarget || button.disabled) return
    const row = rows[Number(button.dataset.repeatIndex)]
    if (!row || String(row.key) !== button.dataset.repeatKey) return
    const direction = Number(button.dataset.repeatDirection)
    if (direction !== -1 && direction !== 1) {
      if (canRemove) engine.removeRepeatItem(parent, row.index)
      return
    }
    const to = row.index + direction
    if (!canMove || !inRange(to)) return
    pendingFocus.current = { key: row.key, direction: inRange(to + direction) ? direction : -direction }
    if (!engine.moveRepeatItem(parent, row.index, to).values.length) pendingFocus.current = null
  }
  const actions = (row: RepeatRow) => <RepeatControls rowKey={row.key} index={row.index} label={row.label} count={count}
    canMove={canMove} canRemove={canRemove} t={t} />
  const columns: TableColumn<RepeatRow>[] = [
    { id: 'item', header: t('form.repeatRow'), rowHeader: true, cell: row => row.label },
    ...node.children.flatMap((id): TableColumn<RepeatRow>[] => {
      const child = schema.nodes[id]
      if (child?.kind === 'field' && !options.revealHidden && options.registry.designOnly(child)) return []
      const label = child?.label && engine.interpolate(child.label, parent.slice(0, -1))
      return [{ id, header: label || (child?.kind === 'field' ? child.key : t('form.group')),
        cell: (row: RepeatRow) => renderNodes(row.path, [id]) }]
    }),
  ]
  if (canRemove || canMove) columns.push({ id: 'actions', header: t('form.repeatActions'), cell: actions })

  return <fieldset ref={group} className={styles.group} disabled={mode !== 'design' && !state.enabled}
    data-repeat-group onClick={edit ? actOnRow : undefined}>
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
