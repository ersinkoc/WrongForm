import { pageFlow, ruleSyntaxIssue, samePageFlow } from '@wrongform/builder-core'
import type { FormSchema, PageFlowDraft, PageFlowError } from '@wrongform/builder-core'
import { AddIcon, Button, Field, Select, TrashIcon } from '@wrongform/ui'
import { useLayoutEffect, useRef, useState } from 'react'
import { PageVisualCondition } from './page-visual-condition.js'
import type { PageVisualConditionOptions } from './page-visual-condition.js'
import { WfxField } from './wfx-field.js'
import type { WfxReferenceProps } from './wfx-field.js'

type Page = FormSchema['pages'][number]
type Branch = PageFlowDraft['next'][number]
interface BranchRow { readonly id: string; readonly rule: Branch }

function branchRows(flow: PageFlowDraft): BranchRow[] {
  return flow.next.map((rule, index) => ({ id: String(index), rule }))
}

export function PageFlowSettings({ page, pages, apply, fields, emptyChecks, ...references }: WfxReferenceProps & {
  readonly page: Page
  readonly pages: readonly Page[]
  readonly fields: () => PageVisualConditionOptions['fields']
  readonly emptyChecks: PageVisualConditionOptions['emptyChecks']
  readonly apply: (original: PageFlowDraft, draft: PageFlowDraft) => PageFlowError | null
}) {
  const { locale, t } = references
  const visual = { fields: fields(), emptyChecks, locale, t }
  const [original, setOriginal] = useState(() => pageFlow(page))
  const [visible, setVisible] = useState(original.visible)
  const [branches, setBranches] = useState(() => branchRows(original))
  const [error, setError] = useState<PageFlowError | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<{ readonly branchId: string | undefined } | null>(null)
  useLayoutEffect(() => {
    const focus = pendingFocus.current
    if (!focus) return
    pendingFocus.current = null
    if (focus.branchId === undefined) addButton.current?.focus()
    else form.current?.querySelector<HTMLTextAreaElement>(`[data-branch="${CSS.escape(focus.branchId)}"] textarea`)?.focus()
  }, [branches])
  const draft = { visible: visible.trim() ? visible : '', next: branches.map(({ rule }) => rule) }
  const stale = error?.error === 'conflict' || !samePageFlow(pageFlow(page), original)
  const invalid = (draft.visible && ruleSyntaxIssue(draft.visible))
    || branches.some(({ rule }) => Boolean(ruleSyntaxIssue(rule.when)))
  const targets = [
    { value: '$submit' as const, label: t('builder.pageFlowSubmit') },
    ...pages.flatMap((item, index) => item.id === page.id ? [] : [{
      value: item.id, label: item.title?.[locale] || t('builder.page', { number: index + 1 }),
    }]),
  ]

  function changeVisibility(value: string) {
    setVisible(value)
    setError(null)
  }

  function setRows(rows: BranchRow[]) {
    setBranches(rows)
    setError(null)
  }

  function add() {
    const id = crypto.randomUUID()
    pendingFocus.current = { branchId: id }
    setRows([...branches, { id, rule: { when: 'true', goto: '$submit' } }])
  }

  function change(index: number, patch: Partial<Branch>) {
    const row = branches[index]
    if (row) setRows(branches.with(index, { ...row, rule: { ...row.rule, ...patch } }))
  }

  function move(index: number, direction: -1 | 1) {
    const row = branches[index]
    const destination = branches[index + direction]
    if (row && destination) {
      pendingFocus.current = { branchId: row.id }
      setRows(branches.with(index, destination).with(index + direction, row))
    }
  }

  function remove(index: number) {
    const remaining = branches.toSpliced(index, 1)
    pendingFocus.current = { branchId: (remaining[index] ?? remaining.at(-1))?.id }
    setRows(remaining)
  }

  return <form ref={form} className="grid min-w-0 gap-4" onSubmit={event => {
    event.preventDefault()
    if (!invalid && !stale && !samePageFlow(original, draft)) setError(apply(original, draft))
  }}>
    <WfxField {...references} label={t('builder.pageFlowVisibility')} description={t('builder.pageFlowVisibilityHelp')}
      value={visible} allowEmpty rows={2} error={error?.error === 'invalid' && error.field === 'visible' ? t('builder.ruleExpressionType') : undefined}
      change={changeVisibility} actions={<PageVisualCondition {...visual} value={visible} allowEmpty
        title={t('builder.pageFlowVisibility')} change={changeVisibility} />} />
    <p className="text-sm text-(--wf-color-muted)">{t('builder.pageFlowHelp')}</p>
    <div className="grid gap-3">
      {branches.map(({ id, rule }, index) => <fieldset key={id} data-branch={id}
        className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) px-3 pb-3">
        <legend className="px-1 text-sm font-medium">{t('builder.pageFlowBranch', { number: index + 1 })}</legend>
        <WfxField {...references} label={t('builder.pageFlowCondition')} value={rule.when} rows={2}
          error={error?.error === 'invalid' && error.field === index ? t('builder.ruleExpressionType') : undefined}
          change={when => change(index, { when })}
          actions={<PageVisualCondition {...visual} value={rule.when}
            title={t('builder.pageFlowBranch', { number: index + 1 })} change={when => change(index, { when })} />} />
        <Field label={t('builder.pageFlowDestination')}
          error={error?.error === 'target' && error.field === index ? t('builder.pageFlowTargetUnavailable') : undefined}>
          {control => <Select value={rule.goto} options={targets} triggerProps={control} placeholder={t('builder.pageFlowTargetUnavailable')}
            onValueChange={value => {
              const target = targets.find(target => target.value === value)
              if (target) change(index, { goto: target.value })
            }} />}
        </Field>
        <div className="flex flex-wrap gap-1">
          <Button type="button" variant="ghost" disabled={index === 0} onClick={() => move(index, -1)}>{t('builder.pageFlowUp')}</Button>
          <Button type="button" variant="ghost" disabled={index === branches.length - 1} onClick={() => move(index, 1)}>{t('builder.pageFlowDown')}</Button>
          <Button type="button" variant="ghost" onClick={() => remove(index)}>
            <TrashIcon width={15} height={15} />{t('builder.pageFlowRemove')}
          </Button>
        </div>
      </fieldset>)}
      <Button ref={addButton} type="button" variant="secondary" className="justify-self-start" onClick={add}>
        <AddIcon width={16} height={16} />{t('builder.pageFlowAdd')}
      </Button>
    </div>
    {stale && <div className="grid justify-items-start gap-2">
      <p role="alert" className="text-sm">{t('builder.pageFlowConflict')}</p>
      <Button type="button" variant="secondary" onClick={() => {
        const latest = pageFlow(page)
        pendingFocus.current = { branchId: undefined }
        setOriginal(latest)
        setVisible(latest.visible)
        setRows(branchRows(latest))
      }}>{t('builder.pageFlowReload')}</Button>
    </div>}
    <Button className="justify-self-start" type="submit" disabled={Boolean(invalid) || stale || samePageFlow(original, draft)}>
      {t('builder.applyPageFlow')}
    </Button>
  </form>
}
