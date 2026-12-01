import type { Layout } from '@wrongform/schema'
import type { CSSProperties, ReactNode } from 'react'
import styles from './renderer.module.css'

export interface GridItem {
  readonly id: string
  readonly layout: Layout
  readonly content: ReactNode
}

interface GridPosition extends CSSProperties {
  readonly '--wf-grid-row': number
  readonly '--wf-grid-start': number
  readonly '--wf-grid-span': number
}

function gridPositions(items: readonly GridItem[]): GridPosition[] {
  const columns = 12
  let row = 1
  let next = 1

  return items.map(({ layout: { newRow, span, start } }) => {
    const first = start === undefined ? undefined : Math.min(start, columns + 1 - span)
    if (next > 1 && (newRow || (first ?? next) < next || next + span > columns + 1)) {
      row++
      next = 1
    }
    const column = first ?? next
    next = column + span

    return { '--wf-grid-row': row, '--wf-grid-start': column, '--wf-grid-span': span }
  })
}

export function Grid({ items }: { readonly items: readonly GridItem[] }) {
  const positions = gridPositions(items)
  return <div className={styles.frame}>
    <div className={styles.grid} data-wf-grid>
      {items.map(({ id, content }, index) => (
        <div key={id} className={styles.cell} style={positions[index]}>{content}</div>
      ))}
    </div>
  </div>
}
