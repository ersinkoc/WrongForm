import { ruleSyntaxIssue } from '@wrongform/builder-core'
import type { NodeId, RuleReference } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Field } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { completionRange, insertRuleReference } from './wfx-completion.js'
import type { CompletionRange } from './wfx-completion.js'
import { WfxInput } from './wfx-input.js'
import { WfxReferenceMenu } from './wfx-reference-menu.js'

export interface WfxReferenceProps {
  readonly locale: string
  readonly references: () => readonly RuleReference[]
  readonly highlightReference?: ((nodeId: NodeId | undefined) => void) | undefined
  readonly t: FormViewProps['t']
}

export function WfxField({ value, label, description, error, rows = 4, allowEmpty, required = false, actions, change, locale, references, highlightReference, t }: WfxReferenceProps & {
  readonly value: string
  readonly label: string
  readonly description?: string | undefined
  readonly error?: string | undefined
  readonly rows?: number
  readonly allowEmpty?: boolean
  readonly required?: boolean
  readonly actions?: ReactNode
  readonly change: (value: string) => void
}) {
  const [completion, setCompletion] = useState<{ range: CompletionRange; choices: readonly RuleReference[] } | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const returnSelection = useRef<{ start: number; end: number } | null>(null)
  useEffect(() => () => highlightReference?.(undefined), [highlightReference])
  const issue = allowEmpty && !value.trim() ? undefined : ruleSyntaxIssue(value)
  let feedback: string | undefined
  if (issue) {
    const lines = value.slice(0, issue.start).split('\n')
    feedback = t('builder.ruleSyntax', { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 })
  } else feedback = error

  function showReferences(complete: boolean) {
    const start = input.current?.selectionStart ?? value.length
    const end = input.current?.selectionEnd ?? start
    const range = completionRange(value, start, end, complete)
    const prefix = range.prefix.toLowerCase()
    returnSelection.current = complete ? { start, end } : null
    setCompletion({ range, choices: references().filter(reference => reference.name.toLowerCase().startsWith(prefix)) })
  }

  function chooseReference(reference: RuleReference) {
    if (!completion) return
    const next = insertRuleReference(value, completion.range, reference)
    change(next.value)
    returnSelection.current = { start: next.caret, end: next.caret }
  }

  function restoreCaret(event: Event) {
    const selection = returnSelection.current
    const control = input.current
    returnSelection.current = null
    if (!selection || !control) return
    event.preventDefault()
    control.focus()
    control.setSelectionRange(selection.start, selection.end)
  }

  return <div className="grid min-w-0 gap-2">
    <Field label={label} error={feedback} description={description} required={required}>
      {control => <WfxInput {...control} ref={input} value={value} rows={rows} highlight={issue?.code !== 'expr.too_long'}
        aria-keyshortcuts="Control+Space" onChange={event => change(event.currentTarget.value)} onKeyDown={event => {
          if (event.code !== 'Space' || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          if (!event.repeat) showReferences(true)
        }} />}
    </Field>
    <div className="flex flex-wrap gap-2">
      {actions}
      <WfxReferenceMenu open={completion !== null} references={completion?.choices ?? []} locale={locale} t={t}
        onOpenChange={open => {
          if (open) showReferences(false)
          else { setCompletion(null); highlightReference?.(undefined) }
        }}
        onChoose={chooseReference} onHighlight={node => highlightReference?.(node)} onCloseAutoFocus={restoreCaret} />
    </div>
  </div>
}
