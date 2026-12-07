import { nodeIdSchema, paletteLabel } from '@wrongform/builder-core'
import type { BuilderField, FormSchema, Node, NodeId, PageId } from '@wrongform/builder-core'
import type { BuilderLintDef } from '@wrongform/plugin-sdk/client'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, CloseIcon, Dialog, IconButton, PulseIcon } from '@wrongform/ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AiSuggestionReview } from './ai-review.js'
import type { AiSuggestionReviewOptions } from './ai-review.js'
import styles from '../builder.module.css'

export type LoadBuilderSuggestions = (signal: AbortSignal) => Promise<{ readonly rules: readonly BuilderLintDef[]; readonly failed: boolean }>

interface SuggestionsProps {
  readonly load?: LoadBuilderSuggestions
  readonly ai?: AiSuggestionReviewOptions
  readonly schema: FormSchema
  readonly fields: readonly BuilderField[]
  readonly label: (node: Node) => string
  readonly locale: string
  readonly locate: (id: NodeId) => void
  readonly focusField: (id: NodeId) => boolean
  readonly choosePage: (id: PageId) => void
  readonly t: FormViewProps['t']
}

export function Suggestions(props: SuggestionsProps) {
  const { t, focusField } = props
  const destination = useRef<NodeId | null>(null)
  function locate(id: NodeId) {
    destination.current = id
    props.locate(id)
  }
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button variant="secondary"><PulseIcon width={16} height={16} />{t('builder.suggestions')}</Button></Dialog.Trigger>
    <Dialog.Content className={styles.drawer} portalContainer={document.body} onCloseAutoFocus={event => {
      const id = destination.current
      destination.current = null
      if (id && focusField(id)) event.preventDefault()
    }}>
      <div className={styles.drawerHeader}>
        <Dialog.Title>{t('builder.suggestions')}</Dialog.Title>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
      </div>
      <Dialog.Description>{t('builder.suggestionsDescription')}</Dialog.Description>
      {props.load && <SuggestionList {...props} load={props.load} locate={locate} />}
      {props.ai && <AiSuggestionReview {...props.ai} schema={props.schema} locale={props.locale} label={props.label} t={t} locate={locate} />}
    </Dialog.Content>
  </Dialog.Root>
}

function SuggestionList({ load, schema, fields, t, label, locale, locate, choosePage }: SuggestionsProps & { readonly load: LoadBuilderSuggestions }) {
  const [result, setResult] = useState<Awaited<ReturnType<LoadBuilderSuggestions>> | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal).then(result => {
      if (!controller.signal.aborted) setResult(result)
    }, () => {
      if (!controller.signal.aborted) setResult({ rules: [], failed: true })
    })
    return () => controller.abort()
  }, [load, retry])

  const lintContext = useMemo(() => {
    const pii = new Set(fields.filter(field => field.pii).map(field => `${field.id}@${field.version}`))
    return { isPii: (type: string, version: number) => pii.has(`${type}@${version}`) }
  }, [fields])
  const evaluated = useMemo(() => {
    let failed = false
    const issues = result?.rules.flatMap(rule => {
      try { return rule.run(schema, lintContext).map((issue, index) => ({ id: `${rule.name}/${index}`, issue })) }
      catch { failed = true; return [] }
    }) ?? []
    return { issues, failed }
  }, [result, schema, lintContext])
  if (!result) return <p role="status">{t('builder.suggestionsLoading')}</p>
  const { issues } = evaluated
  const failed = result.failed || evaluated.failed
  return <div className="grid min-w-0 gap-4">
    {failed && <div className="grid justify-items-start gap-2">
      <p role="alert">{t('builder.suggestionsFailed')}</p>
      <Button variant="secondary" onClick={() => { setResult(null); setRetry(value => value + 1) }}>{t('app.retry')}</Button>
    </div>}
    {!failed && !issues.length && <p role="status">{t('builder.suggestionsEmpty')}</p>}
    {!!issues.length && <ul className="grid min-w-0 gap-2">
      {issues.map(({ id, issue }) => {
        const [section, key] = issue.path ?? []
        const nodeId = section === 'nodes' ? nodeIdSchema.safeParse(key).data : undefined
        const node = nodeId ? schema.nodes[nodeId] : undefined
        const page = section === 'pages' && typeof key === 'number' ? schema.pages[key] : undefined
        const pageLabel = page?.title && paletteLabel(page.title, locale) || (typeof key === 'number' ? t('builder.page', { number: key + 1 }) : '')
        const message = (typeof issue.message === 'string' ? issue.message : paletteLabel(issue.message, locale)) || issue.code
        return <li key={id} className="grid min-w-0 justify-items-start gap-1 rounded-lg border border-(--wf-color-border) bg-(--wf-color-surface) p-3 text-sm wrap-anywhere">
          <span>{message}</span>
          {node && <Dialog.Close asChild><Button variant="ghost" onClick={() => locate(node.id)}>{label(node)}</Button></Dialog.Close>}
          {page && <Dialog.Close asChild><Button variant="ghost" onClick={() => choosePage(page.id)}>{pageLabel}</Button></Dialog.Close>}
        </li>
      })}
    </ul>}
  </div>
}
