import { v } from '@oxog/vld'
import { textSchema } from '@wrongform/plugin-sdk/client'
import type { ExprType, FieldNode, FieldTypeDef, Text, VldSchema } from '@wrongform/plugin-sdk/client'
import { defaultChoices, pinned, shuffleOptions, usableChoices } from './choice.js'
import { exportComponentLabel } from './export-label.js'
import { choiceCountError, multipleChoiceValue } from './multiple-choice.js'
import { characterLimit, textValue } from './text-value.js'

const commentRule = v.enum(['none', 'optional', 'required'])
const choice = v.strictObject({
  value: v.string(), label: textSchema, description: textSchema.optional(), image: v.string().optional(),
  pinned, comment: commentRule.exactOptional(),
  commentLabel: textSchema.meta({ 'x-wrongform-ui': 'localized-text' }).exactOptional(),
})
export type CommentedChoice = v.infer<typeof choice>
const choices: VldSchema<CommentedChoice[]> = v.array(choice).min(1).refine(usableChoices, 'Use distinct option values and a label for each choice.')
  .meta({ 'x-wrongform-ui': 'input-rows' }).default(defaultChoices)
const baseProps = {
  choices, shuffle: shuffleOptions, comment: commentRule.default('optional'), commentMaxLength: characterLimit.exactOptional(),
  columns: v.number().int().min(1).max(4).default(1),
}
const singleProps = v.strictObject(baseProps)
const multipleProps = v.strictObject({
  ...baseProps, minSelected: v.number().int().min(0).default(0), maxSelected: v.number().int().min(1).exactOptional(),
})
export type RadioCommentProps = v.infer<typeof singleProps>
export type CheckboxesCommentProps = v.infer<typeof multipleProps>
type CommentProps = Pick<RadioCommentProps, 'choices' | 'comment' | 'commentMaxLength'>

export interface CommentedAnswer<Selected extends string | string[]> {
  selected: Selected
  comments: Record<string, string>
}

export function selectedValues(selected: string | readonly string[]): readonly string[] {
  return typeof selected === 'string' ? [selected] : selected
}

export function commentRuleOf(option: CommentedChoice, props: Pick<CommentProps, 'comment'>) {
  return option.comment ?? props.comment
}

export function commentOf(comments: Readonly<Record<string, string>> | undefined, key: string): string | undefined {
  return comments && Object.hasOwn(comments, key) ? comments[key] : undefined
}

function commentable(props: CommentProps) {
  return props.choices.filter(option => commentRuleOf(option, props) !== 'none')
}

const rawAnswer = v.object({ selected: v.unknown(), comments: v.record(v.string(), v.string()).default({}) })

function commentedChoice<Selected extends string | string[], Props extends CommentProps>(
  answer: v.Schema<Selected, unknown, unknown>, exprType: ExprType, exportSelection: (selected: Selected) => string,
  answerSchema: (listed: (selected: string | readonly string[]) => boolean, comments: v.Schema<Record<string, string>, unknown, unknown>,
    examples: string[]) => VldSchema<CommentedAnswer<Selected>>) {
  type Value = CommentedAnswer<Selected>
  return {
    exprType: (props: Props): ExprType => ({ kind: 'record', fields: {
      selected: exprType,
      comments: { kind: 'record', fields: Object.fromEntries(commentable(props).map(option => [option.value, 'string' as const])) },
    } }),
    valueSchema(props: Props): VldSchema<Value> {
      const keys = new Set(props.choices.map(option => option.value))
      const listed = v.string().refine(key => keys.has(key), 'Choose a listed option.')
      return answerSchema(selected => {
        const values = selectedValues(selected)
        return new Set(values).size === values.length && values.every(value => keys.has(value))
      }, v.record(listed, v.string()), props.choices.map(option => option.value))
    },
    // Unknown options are kept so that valueSchema rejects them.
    normalize(input: unknown, props: Props): Value | null {
      const value = rawAnswer.safeParse(input).data
      const picked = answer.safeParse(value?.selected).data
      if (!value || !picked?.length) return null
      const known = new Set(props.choices.map(option => option.value))
      const open = new Set(commentable(props).map(option => option.value))
      const selected = new Set(selectedValues(picked))
      const comments = Object.entries(value.comments).filter(([key, text]) =>
        !known.has(key) || open.has(key) && selected.has(key) && text.trim())
      return { selected: picked, comments: Object.fromEntries(comments.map(([key, text]) => [key, text.replace(/\r\n?/gu, '\n')])) }
    },
    isEmpty: (value: Value | null) => !value?.selected.length,
    validate(value: Value, props: Props) {
      const selected = new Set(selectedValues(value.selected))
      return commentable(props).filter(option => selected.has(option.value)).flatMap(option => {
        const text = commentOf(value.comments, option.value)
        const issues: readonly { code: string; message: Text }[] = text?.trim() ? textValue.validate(text, { maxLength: props.commentMaxLength })
          : commentRuleOf(option, props) === 'required'
            ? [{ code: 'core-fields.comment_required', message: { en: 'Enter a comment.', tr: 'Bir yorum yaz.' } }] : []
        return issues.map(({ code, message }) => ({ code, path: ['comments', option.value], message: exportComponentLabel(
          { key: option.value, label: option.label }, message, option.value, ': ') }))
      })
    },
    export: {
      columns: (node: FieldNode, props: Props) => [
        { suffix: '', label: node.label ?? { en: node.key } },
        ...commentable(props).map(({ value, label, commentLabel }) => {
          const option = exportComponentLabel(node, label, value)
          return { suffix: `comment.${value}`, label: exportComponentLabel({ key: value, label: option },
            Object.values(commentLabel ?? {}).some(text => text.trim()) ? commentLabel ?? {} : { en: 'Comment', tr: 'Yorum' }, 'comment') }
        }),
      ],
      cells: (value: Value | undefined, props: Props) => [
        value ? exportSelection(value.selected) : null,
        ...commentable(props).map(option => commentOf(value?.comments, option.value) ?? null),
      ],
    },
  }
}

const listedError = 'Choose distinct listed options.'
const propsHint = 'Give each option a stable value and a distinct label. comment applies to every option unless an option sets its own.'

export const radioCommentField: Extract<FieldTypeDef<RadioCommentProps, CommentedAnswer<string>>, { readonly kind: 'field' }> = {
  ...commentedChoice<string, RadioCommentProps>(v.string(), 'string', selected => selected,
    (listed, comments, examples) => v.strictObject({ selected: v.string().refine(listed, listedError).meta({ examples }), comments })),
  name: 'radio-comment', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Single choice with comment', tr: 'Yorumlu tek seçim' }, propsSchema: singleProps,
  defaultProps: { choices: defaultChoices, comment: 'optional', columns: 1 },
  selection: props => ({ member: 'selected', multiple: false, options: props.choices.map(({ value, label }) => ({ value, label })) }),
  ai: { description: 'One answer from a visible list, with a comment about the chosen option.',
    propsHint: `${propsHint} Read the choice as field.selected.` },
}

const multiple = commentedChoice<string[], CheckboxesCommentProps>(v.array(v.string()), { kind: 'list', item: 'string' }, selected => JSON.stringify(selected),
  (listed, comments, examples) => v.strictObject({ selected: v.array(v.string()).refine(listed, listedError)
    .meta({ examples: [examples.slice(0, 1)] }), comments }))

export const checkboxesCommentField: Extract<FieldTypeDef<CheckboxesCommentProps, CommentedAnswer<string[]>>, { readonly kind: 'field' }> = {
  ...multiple,
  validate: (value, props) => [
    ...multipleChoiceValue.validate(value.selected, { options: props.choices, minSelected: props.minSelected,
      ...(props.maxSelected !== undefined && { maxSelected: props.maxSelected }) }),
    ...multiple.validate(value, props),
  ],
  name: 'checkboxes-comment', version: 1, kind: 'field', category: 'choice', icon: 'text',
  label: { en: 'Multiple choice with comments', tr: 'Yorumlu çoklu seçim' },
  propsSchema: multipleProps.refine(({ choices, minSelected, maxSelected }) => minSelected <= choices.length
    && (maxSelected === undefined || minSelected <= maxSelected), choiceCountError),
  defaultProps: { choices: defaultChoices, comment: 'optional', columns: 1, minSelected: 0 },
  selection: props => ({ member: 'selected', multiple: true, options: props.choices.map(({ value, label }) => ({ value, label })) }),
  ai: { description: 'Several answers from a visible list, with a comment about each chosen option.',
    propsHint: `${propsHint} Read the choices as field.selected, which is a list.` },
}
