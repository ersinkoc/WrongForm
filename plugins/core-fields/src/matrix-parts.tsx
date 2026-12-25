import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { visibleItems } from './types/visible-items.js'

type MatrixField = Omit<FieldRendererProps<unknown, unknown>, 'props' | 'value' | 'onChange' | 'node'>

export function isEditable({ mode, state }: Pick<MatrixField, 'mode' | 'state'>) {
  return mode === 'fill' && state.enabled && !state.readonly
}

/** Rows and columns that are shown now. The design surface shows all of them. */
export function shownItems<Item extends { readonly visible?: string | undefined }>(field: Pick<MatrixField, 'mode' | 'state'>, list: string, items: readonly Item[]) {
  return field.mode === 'design' ? items : visibleItems(list, items, field.state.expressionProps)
}

/** Tells whether the latest change of the visible rows or columns took answers away. An edit or their return clears the notice. */
export function useRemovedAnswers(shown: string, cells: readonly string[]): boolean {
  const answers = cells.join()
  const [last, setLast] = useState({ shown, answers, cells, removed: false })
  if (last.shown !== shown || last.answers !== answers) {
    setLast({ shown, answers, cells, removed: last.shown !== shown && last.cells.some(cell => !cells.includes(cell)) })
  }
  return last.removed
}

export function MatrixGroup({ field, shown, cells, children }: {
  readonly field: MatrixField
  readonly shown: readonly (readonly { readonly value: string }[])[]
  readonly cells: readonly (readonly string[])[]
  readonly children: ReactNode
}) {
  const { ids, mode, t } = field
  const removed = useRemovedAnswers(JSON.stringify(shown.map(items => items.map(item => item.value))), cells.map(cell => JSON.stringify(cell)))
  return <div id={ids.input} role="group" aria-labelledby={ids.label} aria-describedby={field.control?.['aria-describedby']}
    aria-invalid={field.control?.['aria-invalid']} style={{ display: 'grid', gap: 'var(--wf-space-2)', minInlineSize: 0 }}
    onBlur={event => {
      if (isEditable(field) && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }}>
    {children}
    {mode === 'fill' && <small role="status" style={{ color: 'var(--wf-color-muted)' }}>{removed && t('form.matrixAnswersRemoved')}</small>}
  </div>
}

export function MatrixCard({ labelId, label, action, group = false, children }: {
  readonly labelId: string
  readonly label: ReactNode
  readonly action?: ReactNode
  /** Names the card for assistive technology. Leave it off when the content is a labeled group itself. */
  readonly group?: boolean
  readonly children: ReactNode
}) {
  return <div data-matrix-row {...(group && { role: 'group', 'aria-labelledby': labelId })} style={{
    display: 'grid', minInlineSize: 0, gap: 'var(--wf-space-2)', padding: 'var(--wf-space-3)',
    border: '1px solid var(--wf-color-border)', borderRadius: 'var(--wf-radius)',
  }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--wf-space-2)' }}>
      <strong id={labelId} style={{ overflowWrap: 'anywhere' }}>{label}</strong>
      {action}
    </div>
    {children}
  </div>
}

/** Cells of one card. They share a line when there is room and stack on narrow screens. */
export const cellGrid = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 11rem), 1fr))', gap: 'var(--wf-space-2) var(--wf-space-3)', minInlineSize: 0,
} as const
