import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { CheckboxGroup, RadioGroup, Textarea } from '@wrongform/ui'
import { useState } from 'react'
import { choices, multipleChoices } from './choice-controls.js'
import { commentOf, commentRuleOf, selectedValues } from './types/commented-choice.js'
import type { CheckboxesCommentProps, CommentedAnswer, CommentedChoice, RadioCommentProps } from './types/commented-choice.js'

function useCommentedChoice<Selected extends string | string[]>(field: FieldRendererProps<RadioCommentProps, CommentedAnswer<Selected>>) {
  const { ids, props, state, locale, value, mode, t } = field
  // Comments typed so far. An option that is chosen again gets its comment back until the whole answer is cleared.
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const editable = mode === 'fill' && state.enabled && !state.readonly
  const known = value ? { ...typed, ...value.comments } : {}
  const selected = new Set(value ? selectedValues(value.selected) : [])
  const byValue = new Map(props.choices.map(option => [option.value, option]))

  function select(next: Selected) {
    if (!editable) return
    setTyped(known)
    field.onChange({ selected: next, comments: Object.fromEntries(selectedValues(next).flatMap(key => {
      const text = commentOf(known, key)
      return text === undefined ? [] : [[key, text]]
    })) })
  }

  function comment(option: CommentedChoice) {
    const rule = commentRuleOf(option, props)
    if (!value || rule === 'none' || !selected.has(option.value)) return null
    const id = `${ids.input}-comment-${props.choices.indexOf(option)}`
    const label = resolveText(option.label, locale, 'en') || option.value
    const invalid = state.issues.some(issue => issue.path.at(-2) === 'comments' && issue.path.at(-1) === option.value)
    return <div role="group" aria-label={label} style={{ display: 'grid', gap: 'var(--wf-space-1)', minInlineSize: 0, paddingInlineStart: 'var(--wf-space-6)' }}>
      <label htmlFor={id} style={{ fontSize: 'var(--wf-font-size-small)', overflowWrap: 'anywhere' }}>
        {resolveText(option.commentLabel ?? {}, locale, 'en') || t('form.optionComment', { option: label })}
        {rule === 'required' && <span aria-hidden="true"> *</span>}
      </label>
      <Textarea id={id} rows={2} maxLength={props.commentMaxLength} required={rule === 'required'} aria-invalid={invalid || undefined}
        disabled={!state.enabled} readOnly={!editable} value={commentOf(known, option.value) ?? ''} onChange={event => {
          if (!editable) return
          const text = event.currentTarget.value
          setTyped({ ...known, [option.value]: text })
          field.onChange({ selected: value.selected, comments: { ...value.comments, [option.value]: text } })
        }} />
    </div>
  }

  return {
    editable, select, options: choices(props.choices, locale),
    group: {
      id: ids.input, 'aria-labelledby': ids.label, 'aria-describedby': field.control?.['aria-describedby'],
      'aria-invalid': field.control?.['aria-invalid'], columns: props.columns,
      renderDetail: ({ value: key }: { readonly value: string }) => {
        const option = byValue.get(key)
        return option ? comment(option) : null
      },
      onBlur: (event: { readonly currentTarget: Element; readonly relatedTarget: EventTarget | null }) => {
        if (editable && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) field.onBlur()
      },
    },
  }
}

export function RadioCommentControl(field: FieldRendererProps<RadioCommentProps, CommentedAnswer<string>>) {
  const { editable, select, options, group } = useCommentedChoice(field)
  return <RadioGroup {...field.control} {...group} disabled={!editable} value={field.value?.selected ?? ''} options={options} onValueChange={select} />
}

export function CheckboxesCommentControl(field: FieldRendererProps<CheckboxesCommentProps, CommentedAnswer<string[]>>) {
  const { editable, select, options, group } = useCommentedChoice(field)
  const selected = field.value?.selected ?? []
  return <CheckboxGroup {...group} value={selected} onValueChange={select}
    options={multipleChoices(options, selected, field.props.maxSelected, editable)} />
}
