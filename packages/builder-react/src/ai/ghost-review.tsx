import { reviewAiProposal } from '@wrongform/builder-core'
import type { BuilderRejection, FormSchema, NodeRegistry, Op, PageId, Transaction } from '@wrongform/builder-core'
import { resolveText } from '@wrongform/plugin-sdk/client'
import { createDesignEngine, FormView } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Checkbox, Field, Select, Tabs } from '@wrongform/ui'
import { useId, useMemo, useState } from 'react'
import styles from './ghost-review.module.css'

export interface AiReviewProposal {
  readonly original: FormSchema
  readonly preview: FormSchema
  readonly transaction: Transaction
}

interface GhostReviewProps {
  readonly proposal: AiReviewProposal
  readonly registry: NodeRegistry
  readonly engineRegistry: Parameters<typeof createDesignEngine>[1]
  readonly fieldRegistry: FormViewProps['registry']
  readonly t: FormViewProps['t']
  readonly pageId?: PageId
  readonly busy?: boolean
  readonly rejections?: readonly BuilderRejection[]
  readonly onApply?: (tx: Transaction) => void
}

type Review = ReturnType<typeof reviewAiProposal>

const uploads: FormViewProps['uploads'] = {
  async upload() { throw new Error('Review preview cannot upload files') },
}
const noData = async () => []

function pageName(schema: FormSchema, id: PageId, t: FormViewProps['t']) {
  const page = schema.pages.find(item => item.id === id)
  const locale = schema.settings.defaultLocale
  return page && ((page.title && resolveText(page.title, locale, locale)) || t('builder.aiReview.untitledPage'))
}

function operationTarget(op: Op, { original, preview }: AiReviewProposal, t: FormViewProps['t']): string | undefined {
  const node = op.kind === 'node.insert' ? op.node : 'nodeId' in op
    ? original.nodes[op.nodeId] ?? preview.nodes[op.nodeId] : undefined
  if (node) {
    const locale = preview.settings.defaultLocale
    return (node.label && resolveText(node.label, locale, original.settings.defaultLocale))
      || ('key' in node && node.key) || t('form.group')
  }
  if ('pageId' in op) return pageName(original, op.pageId, t) ?? pageName(preview, op.pageId, t)
  if (op.kind === 'page.insert') return pageName(preview, op.page.id, t)
  if (op.kind === 'variable.delete') return op.name
  if (op.kind === 'variable.upsert') return op.variable.name
  if (op.kind === 'form.locale.add') return op.locale
  if ('path' in op) return op.path.join(' › ')
  return undefined
}

function reviewError(code: string, t: FormViewProps['t']) {
  if (code === 'target_deleted' || code === 'parent_deleted') return t('builder.aiReview.targetMissing')
  if (code === 'revision_changed') return t('builder.aiReview.draftChanged')
  return t('builder.aiReview.operationInvalid')
}

function ReviewPage({ schema, ghosts, pageId, onPageChange, engineRegistry, fieldRegistry, t }: {
  readonly schema: FormSchema
  readonly ghosts: Review['originalGhosts']
  readonly pageId: PageId | undefined
  readonly onPageChange: (id: PageId) => void
} & Pick<GhostReviewProps, 'engineRegistry' | 'fieldRegistry' | 't'>) {
  const locale = schema.settings.defaultLocale
  const page = schema.pages.find(item => item.id === pageId) ?? schema.pages[0]
  const engine = useMemo(() => createDesignEngine(schema, engineRegistry, {
    now: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', locale,
  }), [schema, engineRegistry, locale])

  return <div className={styles.preview}>
    {schema.pages.length > 1 && <Field label={t('builder.aiReview.page')}>
      {control => <Select triggerProps={control} value={page?.id ?? ''} onValueChange={value => {
        const match = schema.pages.find(item => item.id === value)
        if (match) onPageChange(match.id)
      }} options={schema.pages.map(item => ({ value: item.id, label: pageName(schema, item.id, t) || item.id }))} />}
    </Field>}
    {engine && page
      ? <FormView schema={schema} engine={engine} registry={fieldRegistry} pageId={page.id} locale={locale}
          t={t} mode="design" uploads={uploads} dataSource={noData} design={{ ghostChanges: ghosts }} />
      : <p className={styles.empty}>{t('builder.aiReview.previewUnavailable')}</p>}
  </div>
}

export function GhostReview({ proposal, registry, engineRegistry, fieldRegistry, t, pageId, busy, rejections, onApply }: GhostReviewProps) {
  const id = useId()
  const { original, transaction } = proposal
  const [selected, setSelected] = useState(() => new Set(transaction.ops.map(item => item.opId)))
  const [activePage, setActivePage] = useState(pageId)
  const review = useMemo(() => reviewAiProposal(original, transaction, selected, registry, engineRegistry),
    [original, transaction, selected, registry, engineRegistry])
  const action = selected.size === transaction.ops.length ? 'applyAll' : 'applySelected'
  const operationErrors = new Map<string, Pick<BuilderRejection, 'code' | 'path'>>([
    ...review.issues.flatMap(issue => issue.kind === 'operation' ? [[issue.opId, issue.error] as const] : []),
    ...(rejections?.map(issue => [issue.opId, issue] as const) ?? []),
  ])
  const schemaIssues = review.issues.filter(issue => issue.kind === 'schema')
  const previewProps = { pageId: activePage, onPageChange: setActivePage, engineRegistry, fieldRegistry, t }

  return <section className={styles.review} aria-labelledby={`${id}-title`}>
    <header className={styles.heading}>
      <h3 id={`${id}-title`}>{t('builder.aiReview.title')}</h3>
      {transaction.label && <p>{transaction.label}</p>}
    </header>
    <div className={styles.layout}>
      <fieldset className={styles.operations} disabled={busy}>
        <legend>{t('builder.aiReview.operations')}</legend>
        <p className={styles.count} role="status">{t('builder.aiReview.count', { selected: selected.size, total: transaction.ops.length })}</p>
        <ul className={styles.choices}>
          {transaction.ops.map(({ opId, op }, index) => {
            const target = operationTarget(op, proposal, t)
            const error = operationErrors.get(opId)
            const option = `${id}-op-${index}`
            return <li key={opId}>
              <label className={styles.choice} htmlFor={option} data-error={error !== undefined || undefined}>
                <Checkbox id={option} disabled={busy ?? false} checked={selected.has(opId)}
                  aria-labelledby={`${option}-label`} aria-describedby={error ? `${option}-error` : undefined}
                  onCheckedChange={checked => setSelected(current => {
                    const next = new Set(current)
                    if (checked === true) next.add(opId)
                    else next.delete(opId)
                    return next
                  })} />
                <span id={`${option}-label`}><span>{t(`builder.aiReview.op.${op.kind}`)}</span>{target && <strong>{target}</strong>}</span>
                {error && <span id={`${option}-error`} className={styles.issue}>{reviewError(error.code, t)}
                  {error.path?.length ? <code>{error.path.join(' › ')}</code> : null}
                </span>}
              </label>
            </li>
          })}
        </ul>
      </fieldset>
      <Tabs.Root defaultValue="proposed" className={styles.tabs}>
        <Tabs.List aria-label={t('builder.aiReview.views')}>
          <Tabs.Trigger value="original">{t('builder.aiReview.original')}</Tabs.Trigger>
          <Tabs.Trigger value="proposed">{t('builder.aiReview.proposed')}</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="original"><ReviewPage {...previewProps} schema={original} ghosts={review.originalGhosts} /></Tabs.Content>
        <Tabs.Content value="proposed"><ReviewPage {...previewProps} schema={review.preview} ghosts={review.proposedGhosts} /></Tabs.Content>
      </Tabs.Root>
    </div>
    <footer className={styles.footer}>
      {schemaIssues.length > 0 && <div role="alert" className={styles.issue}>
        <span>{t('builder.aiReview.schemaInvalid')}</span>
        <ul>{schemaIssues.map(({ issue }, index) => <li key={index}><code>{issue.path.join(' › ')}</code> {issue.message ?? issue.code}</li>)}</ul>
      </div>}
      {review.issues.length > 0 && !schemaIssues.length && <p role="alert" className={styles.issue}>{t('builder.aiReview.selectionInvalid')}</p>}
      {rejections?.length ? <p role="alert" className={styles.issue}>{t('builder.aiReview.rejected')}</p> : null}
      {!review.issues.length && !review.canApply && <p role="status" className={styles.empty}>{t('builder.aiReview.noChanges')}</p>}
      {onApply && <Button type="button" disabled={!review.canApply || Boolean(busy)} onClick={() => onApply({
        txId: `tx_${crypto.randomUUID()}`, baseRev: transaction.baseRev, source: 'ai', ops: [...review.ops],
        ...(transaction.label !== undefined && { label: transaction.label }),
      })}>{t(`builder.aiReview.${busy ? 'applying' : action}`)}</Button>}
    </footer>
  </section>
}
