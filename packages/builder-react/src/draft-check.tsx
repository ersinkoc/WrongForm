import type { DraftCheckIssue, DraftCheckResult, FormSchema, Node, NodeId, WebSocketBuilderTransport } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Badge, Button, CheckIcon, ChevronEndIcon, CloseIcon, Dialog, IconButton } from '@wrongform/ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import styles from './builder.module.css'

interface DraftCheckProps {
  readonly check: WebSocketBuilderTransport['checkDraft']
  readonly rev: number
  readonly pending: boolean
  readonly nodes: FormSchema['nodes']
  readonly label: (node: Node) => string
  readonly locate: (id: NodeId) => void
  readonly focusField: (id: NodeId) => boolean
  readonly t: FormViewProps['t']
}

type CheckState = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'ready'; readonly result: DraftCheckResult }
const titles: Readonly<Record<string, string>> = {
  'dataset.unavailable': 'builder.checkDatasetUnavailable',
  'dataset.value_column': 'builder.checkDatasetValueColumn',
  'dataset.label_column': 'builder.checkDatasetLabelColumn',
  'validator.unknown': 'builder.checkUnknownValidator',
  'validator.params_invalid': 'builder.checkValidatorOptions',
  'form.media_unavailable': 'builder.checkMediaUnavailable',
  'form.choice_image_missing': 'builder.checkChoiceImageMissing',
  'form.choice_alt_missing': 'builder.checkChoiceAltMissing',
  'field.check_failed': 'builder.checkFieldFailure',
  'core-fields.repeat_key_conflict': 'builder.checkRepeatKeyConflict',
  'core-fields.matrix_required_hidden': 'builder.checkMatrixRequiredHidden',
  'core-fields.matrix_hidden_row_read': 'builder.checkMatrixHiddenRowRead',
  'expr.unknown_ref': 'builder.checkUnknownField',
  'expr.syntax': 'builder.checkExpression',
  'expr.type': 'builder.checkExpressionType',
  'expr.cycle': 'builder.checkCycle',
}

export function DraftCheck(props: DraftCheckProps) {
  const { pending, t, locate, focusField } = props
  const destination = useRef<NodeId | null>(null)
  return <Dialog.Root>
    <Dialog.Trigger asChild><Button variant="secondary" disabled={pending}>
      <CheckIcon width={16} height={16} />{t('builder.checkForm')}
    </Button></Dialog.Trigger>
    <Dialog.Content className={styles.drawer} portalContainer={document.body} aria-describedby={undefined}
      onCloseAutoFocus={event => {
        const id = destination.current
        destination.current = null
        if (id && focusField(id)) event.preventDefault()
      }}>
      <div className={styles.drawerHeader}>
        <Dialog.Title>{t('builder.checkForm')}</Dialog.Title>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
      </div>
      <CheckResults {...props} locate={id => { destination.current = id; locate(id) }} />
    </Dialog.Content>
  </Dialog.Root>
}

function CheckResults({ check, rev, pending, nodes, label, locate, t }: DraftCheckProps) {
  const [request, setRequest] = useState(0)
  const [state, setState] = useState<CheckState>({ kind: 'loading' })
  useEffect(() => {
    const abort = new AbortController()
    void check(abort.signal).then(result => {
      if (!abort.signal.aborted) setState(result.success ? { kind: 'ready', result: result.data } : { kind: 'failed' })
    }, () => {
      if (!abort.signal.aborted) setState({ kind: 'failed' })
    })
    return () => abort.abort()
  }, [check, request])

  if (state.kind === 'loading') return <p role="status">{t('builder.checkLoading')}</p>
  if (state.kind === 'failed' || pending || state.result.rev !== rev) {
    return <div className="grid justify-items-start gap-3">
      <p role={state.kind === 'failed' ? 'alert' : 'status'}>{t(state.kind === 'failed' ? 'builder.checkFailed' : 'builder.checkStale')}</p>
      <Button onClick={() => { setState({ kind: 'loading' }); setRequest(value => value + 1) }} disabled={pending}>
        {t('builder.checkAgain')}
      </Button>
    </div>
  }
  if (!state.result.issues.length) return <p className={styles.checkEmpty} role="status">
    <CheckIcon width={19} height={19} />{t('builder.checkEmpty')}
  </p>

  return <DraftIssues issues={state.result.issues} nodes={nodes} label={label} locate={locate} t={t} />
}

export function DraftIssues({ issues, nodes, label, locate, t }: Pick<DraftCheckProps, 'nodes' | 'label' | 'locate' | 't'> & {
  readonly issues: readonly DraftCheckIssue[]
}) {
  const targets = useMemo(() => new Map<string, Node>(Object.values(nodes).map(node => [node.id, node])), [nodes])
  return <ul className={styles.checkList}>{issues.map((issue, index) => {
    const nodeId = issue.path[0] === 'nodes' ? issue.path[1] : undefined
    const node = typeof nodeId === 'string' ? targets.get(nodeId) : undefined
    const knownTitle = Object.hasOwn(titles, issue.code) ? titles[issue.code] : undefined
    const title = knownTitle ? t(knownTitle) : issue.message ?? t('builder.checkIssue', { code: issue.code })
    return <li key={index} className={styles.checkItem}>
      <div className={styles.checkIssueHeading}>
        <Badge tone={issue.severity === 'error' ? 'danger' : 'neutral'}>{t(issue.severity === 'error' ? 'builder.checkError' : 'builder.checkWarning')}</Badge>
        <strong>{title}</strong>
      </div>
      {knownTitle && issue.message && issue.message !== title && <p>{issue.message}</p>}
      {node && <Dialog.Close asChild>
        <Button className="justify-self-start" variant="ghost" onClick={() => locate(node.id)}>
          {t('builder.checkLocate', { field: label(node) })}<ChevronEndIcon width={15} height={15} />
        </Button>
      </Dialog.Close>}
    </li>
  })}</ul>
}

