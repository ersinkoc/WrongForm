import { cx } from '@oxog/classix'
import { useVirtualList } from '@oxog/scrollex'
import { v } from '@oxog/vld'
import { Fragment, useMemo, useState } from 'react'
import type { CSSProperties, FocusEvent, Key, ReactNode } from 'react'
import styles from './table.module.css'

const tableVirtualizationSchema = v.strictObject({
  height: v.number().positive().max(Number.MAX_SAFE_INTEGER),
  rowHeight: v.number().positive().max(Number.MAX_SAFE_INTEGER),
  overscan: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER).exactOptional(),
})

export type TableVirtualization = v.infer<typeof tableVirtualizationSchema>

export interface TableColumn<Row> {
  readonly id: string
  readonly header: ReactNode
  readonly cell: (row: Row) => ReactNode
  readonly rowHeader?: boolean
  readonly width?: CSSProperties['inlineSize']
}

export interface TableProps<Row> {
  readonly label: string
  readonly rows: readonly Row[]
  readonly columns: readonly TableColumn<Row>[]
  readonly getRowKey: (row: Row) => Key
  readonly virtual?: TableVirtualization
  readonly empty?: ReactNode
  readonly className?: string
}

interface RowProps<Row> {
  readonly row: Row
  readonly columns: readonly TableColumn<Row>[]
  readonly rowIndex?: number
  readonly onFocus?: () => void
  readonly onBlur?: (event: FocusEvent<HTMLTableRowElement>) => void
}

function TableRow<Row>({ row, columns, rowIndex, onFocus, onBlur }: RowProps<Row>) {
  return (
    <tr aria-rowindex={rowIndex} onFocusCapture={onFocus} onBlurCapture={onBlur}>
      {columns.map(column => {
        const Cell = column.rowHeader ? 'th' : 'td'
        return <Cell key={column.id} scope={column.rowHeader ? 'row' : undefined}><div className={styles.cell}>{column.cell(row)}</div></Cell>
      })}
    </tr>
  )
}

function Spacer({ columns, size }: { columns: number; size: number }) {
  if (size <= 0) return null
  return <tr aria-hidden="true" className={styles.spacer}><td colSpan={columns} style={{ blockSize: size }} /></tr>
}

interface VirtualBodyProps<Row> extends Pick<TableProps<Row>, 'rows' | 'columns' | 'getRowKey'> {
  readonly viewport: HTMLDivElement
  readonly virtual: TableVirtualization
}

function VirtualBody<Row>({ viewport, virtual, rows, columns, getRowKey }: VirtualBodyProps<Row>) {
  const [focusedKey, setFocusedKey] = useState<Key | null>(null)
  const containerRef = useMemo(() => ({ current: viewport }), [viewport])
  const { rowHeight, overscan = 4 } = virtual
  const { virtualItems } = useVirtualList({
    count: rows.length, estimatedItemHeight: rowHeight, overscan, paddingStart: rowHeight, containerRef,
  })
  const focusedIndex = useMemo(() => focusedKey === null ? -1 : rows.findIndex(row => getRowKey(row) === focusedKey), [focusedKey, getRowKey, rows])
  const indexes = virtualItems.map(item => item.index).filter(index => index < rows.length)
  if (focusedIndex >= 0 && !indexes.includes(focusedIndex)) {
    indexes.push(focusedIndex)
    indexes.sort((left, right) => left - right)
  }
  let nextIndex = 0
  const entries = indexes.map(index => {
    const row = rows[index]
    if (row === undefined) return null
    const key = getRowKey(row)
    const gap = (index - nextIndex) * rowHeight
    nextIndex = index + 1
    return (
      <Fragment key={key}>
        <Spacer columns={columns.length} size={gap} />
        <TableRow
          row={row} columns={columns} rowIndex={index + 2} onFocus={() => setFocusedKey(key)}
          onBlur={event => {
            if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return
            setFocusedKey(previous => previous === key ? null : previous)
          }}
        />
      </Fragment>
    )
  })
  return <tbody>{entries}<Spacer columns={columns.length} size={(rows.length - nextIndex) * rowHeight} /></tbody>
}

type ViewportStyle = CSSProperties & { readonly '--wf-table-row-height': string }

export function Table<Row>({ label, rows, columns, getRowKey, virtual, empty, className }: TableProps<Row>) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const settings = virtual === undefined ? undefined : tableVirtualizationSchema.parse(virtual)
  const viewportStyle: ViewportStyle | undefined = settings && {
    blockSize: settings.height, '--wf-table-row-height': `${settings.rowHeight}px`,
  }
  return (
    <div
      ref={settings ? setViewport : undefined} role="region" aria-label={label} tabIndex={0}
      style={viewportStyle} className={cx(styles.viewport, settings && styles.virtual, className)}
    >
      <table aria-label={label} aria-rowcount={settings ? rows.length + 1 : undefined} className={styles.table}>
        <colgroup>{columns.map(column => <col key={column.id} style={{ inlineSize: column.width }} />)}</colgroup>
        <thead><tr aria-rowindex={settings ? 1 : undefined}>
          {columns.map(column => <th key={column.id} scope="col"><div className={styles.cell}>{column.header}</div></th>)}
        </tr></thead>
        {settings && viewport && rows.length > 0
          ? <VirtualBody viewport={viewport} virtual={settings} rows={rows} columns={columns} getRowKey={getRowKey} />
          : <tbody>{!settings && rows.map(row => <TableRow key={getRowKey(row)} row={row} columns={columns} />)}</tbody>}
      </table>
      {rows.length === 0 && empty && <div className={styles.empty}>{empty}</div>}
    </div>
  )
}
