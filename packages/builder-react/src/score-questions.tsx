import { paletteLabel } from '@wrongform/builder-core'
import type { ScoreSource } from '@wrongform/builder-core'
import type { ScoreQuestion, ScoreRange } from '@wrongform/plugin-sdk/client'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, Field, IconButton, Input, Select, TrashIcon } from '@wrongform/ui'
import type { FieldControlProps } from '@wrongform/ui'
import { useState } from 'react'

type Translate = FormViewProps['t']
type Points = Readonly<Record<string, number>>
/** A question of the form with the name that the builder shows for it. */
export type ScoreSourceOption = ScoreSource & { readonly label: string }

function NumberInput({ value, change, ...control }: Partial<FieldControlProps> & {
  readonly value: number | undefined
  readonly change: (value: number | undefined) => void
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value))
  return <Input {...control} type="number" step="any" value={text} onChange={event => {
    const next = event.currentTarget.value
    setText(next)
    change(next.trim() === '' ? undefined : Number(next))
  }} />
}

function setPoints(points: Points, options: readonly { readonly value: string }[], key: string, value: number | undefined): Record<string, number> {
  // Points of options that no longer exist are dropped here.
  return Object.fromEntries(options.flatMap(option => {
    const next = option.value === key ? value : points[option.value]
    return next === undefined ? [] : [[option.value, next]]
  }))
}

function PointInputs({ options, points, locale, change }: {
  readonly options: NonNullable<ScoreSource['options']>
  readonly points: Points
  readonly locale: string
  readonly change: (points: Record<string, number>) => void
}) {
  return <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
    {options.map(option => <Field key={option.value} label={paletteLabel(option.label, locale)}>{control =>
      <NumberInput {...control} value={points[option.value]} change={value => change(setPoints(points, options, option.value, value))} />}</Field>)}
  </div>
}

function RangeInputs({ ranges, change, t }: {
  readonly ranges: readonly ScoreRange[]
  readonly change: (ranges: ScoreRange[]) => void
  readonly t: Translate
}) {
  const [keys, setKeys] = useState(() => ranges.map(() => crypto.randomUUID()))
  function edit(index: number, name: 'min' | 'max' | 'points', value: number | undefined) {
    const { min, max, points }: Partial<Record<typeof name, number | undefined>> = { ...ranges[index], [name]: value }
    change(ranges.toSpliced(index, 1, { ...(min !== undefined && { min }), ...(max !== undefined && { max }), points: points ?? 0 }))
  }
  return <div className="grid min-w-0 gap-2">
    {ranges.map((range, index) => {
      const number = index + 1
      return <div key={keys[index]} role="group" aria-label={t('builder.score.range', { number })} className="grid min-w-0 grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
        <Field label={t('builder.score.from')}>{control => <NumberInput {...control} value={range.min} change={value => edit(index, 'min', value)} />}</Field>
        <Field label={t('builder.score.to')}>{control => <NumberInput {...control} value={range.max} change={value => edit(index, 'max', value)} />}</Field>
        <Field label={t('builder.score.points')}>{control => <NumberInput {...control} value={range.points} change={value => edit(index, 'points', value)} />}</Field>
        <IconButton label={t('builder.score.removeRange', { number })} onClick={() => {
          setKeys(keys.toSpliced(index, 1))
          change(ranges.toSpliced(index, 1))
        }}><TrashIcon width={16} height={16} /></IconButton>
      </div>
    })}
    <Button variant="secondary" className="justify-self-start" onClick={() => {
      setKeys([...keys, crypto.randomUUID()])
      change([...ranges, { points: 0 }])
    }}><AddIcon width={16} height={16} />{t('builder.score.addRange')}</Button>
  </div>
}

function QuestionPoints({ question, source, locale, change, t }: {
  readonly question: ScoreQuestion
  readonly source: ScoreSource
  readonly locale: string
  readonly change: (question: ScoreQuestion) => void
  readonly t: Translate
}) {
  const base = { value: question.value, source: question.source }
  if (source.kind === 'number') {
    const { ranges, multiply } = question
    return <div className="grid min-w-0 gap-2">
      <Field label={t('builder.score.numberMode')}>{control => <Select triggerProps={control} value={ranges ? 'ranges' : 'multiply'} options={[
        { value: 'multiply', label: t('builder.score.multiplyMode') }, { value: 'ranges', label: t('builder.score.rangesMode') },
      ]} onValueChange={mode => change({ ...base, ...(mode === 'ranges' ? { ranges: [{ points: 0 }] } : { multiply: 1 }) })} />}</Field>
      {ranges ? <RangeInputs ranges={ranges} change={next => change({ ...base, ranges: next })} t={t} />
        : <Field label={t('builder.score.multiply')}>{control =>
          <NumberInput {...control} value={multiply} change={value => change({ ...base, multiply: value ?? 0 })} />}</Field>}
    </div>
  }
  if (source.kind === 'cells') {
    const { rows = [], options = [] } = source
    const cells = question.cells ?? {}
    return <div className="grid min-w-0 gap-3">
      {rows.map(row => <div key={row.value} role="group" aria-label={paletteLabel(row.label, locale)} className="grid min-w-0 gap-1">
        <span className="text-sm font-medium" aria-hidden="true">{paletteLabel(row.label, locale)}</span>
        <PointInputs options={options} points={cells[row.value] ?? {}} locale={locale} change={points => change({ ...base,
          cells: Object.fromEntries(rows.flatMap(({ value }) => {
            const next = value === row.value ? points : cells[value]
            return next && Object.keys(next).length ? [[value, next]] : []
          })) })} />
      </div>)}
    </div>
  }
  const options = source.options ?? [{ value: 'true', label: { [locale]: t('builder.optionYes') } }, { value: 'false', label: { [locale]: t('builder.optionNo') } }]
  return <PointInputs options={options} points={question.points ?? {}} locale={locale} change={points => change({ ...base, points })} />
}

export function ScoreQuestionsControl({ title, questions, sources, locale, change, t }: {
  readonly title: string
  readonly questions: readonly ScoreQuestion[]
  readonly sources: readonly ScoreSourceOption[]
  readonly locale: string
  readonly change: (questions: ScoreQuestion[]) => void
  readonly t: Translate
}) {
  const used = new Set(questions.map(question => question.source))
  const available = sources.filter(({ source }) => !used.has(source))
  function add(source: string) {
    const kind = sources.find(item => item.source === source)?.kind
    if (kind) change([...questions, { value: `question-${crypto.randomUUID()}`, source,
      ...(kind === 'number' ? { multiply: 1 } : kind === 'cells' ? { cells: {} } : { points: {} }) }])
  }
  return <fieldset className="grid min-w-0 gap-3 border-0 p-0">
    <legend className="mb-1 text-sm font-medium">{title}</legend>
    {questions.map((question, index) => {
      const source = sources.find(item => item.source === question.source)
      const name = source?.label ?? question.source
      return <div key={question.value} role="group" aria-label={name} className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) p-3">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="min-w-0 text-sm font-semibold wrap-anywhere" aria-hidden="true">{name}</span>
          <IconButton label={t('builder.score.removeQuestion', { name })} onClick={() => change(questions.toSpliced(index, 1))}>
            <TrashIcon width={16} height={16} />
          </IconButton>
        </div>
        {source ? <QuestionPoints question={question} source={source} locale={locale} t={t}
          change={next => change(questions.toSpliced(index, 1, next))} />
          : <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.score.unavailable')}</p>}
      </div>
    })}
    {available.length > 0 ? <Field label={t('builder.score.addQuestion')}>{control =>
      <Select key={questions.length} triggerProps={control} value="" options={available.map(({ source, label }) => ({ value: source, label }))} onValueChange={add} />}</Field>
      : !questions.length && <p className="m-0 text-sm text-(--wf-color-muted)">{t('builder.score.noQuestions')}</p>}
  </fieldset>
}
