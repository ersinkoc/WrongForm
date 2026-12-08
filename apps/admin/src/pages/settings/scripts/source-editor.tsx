import { tokenize } from '@oxog/codeshine'
import { javascript } from '@oxog/codeshine/languages'
import { useDeferredValue, useId, useMemo, useRef } from 'react'
import { useMessages } from '../../../i18n.js'

const tokenColors: Record<string, string> = {
  keyword: 'text-violet-300', string: 'text-emerald-300', number: 'text-amber-300', comment: 'text-slate-400',
  operator: 'text-sky-300', function: 'text-blue-200', constant: 'text-amber-300', property: 'text-cyan-200',
}
const editorText = 'box-border border-0 px-4 py-4 font-mono text-sm leading-6 tracking-normal whitespace-pre [tab-size:2]'

export function ScriptSourceEditor({ value, onChange, disabled, invalid }: {
  readonly value: string
  readonly onChange?: (source: string) => void
  readonly disabled?: boolean
  readonly invalid?: boolean
}) {
  const { t } = useMessages()
  const id = useId()
  const highlight = useRef<HTMLPreElement>(null)
  const deferred = useDeferredValue(value)
  const tokens = useMemo(() => tokenize(deferred, javascript), [deferred])
  const showHighlights = value === deferred
  return <div className="grid min-w-0 gap-2">
    <label htmlFor={id} className="font-medium">{t('scripts.source')}</label>
    <div dir="ltr" className="relative min-w-0 overflow-hidden rounded-xl border border-slate-700 bg-slate-950 text-slate-100 focus-within:ring-2 focus-within:ring-(--wf-color-focus) forced-colors:border">
      <pre ref={highlight} aria-hidden="true"
        className={`pointer-events-none absolute inset-0 m-0 overflow-hidden forced-colors:hidden ${editorText}`}
        hidden={!showHighlights}>
        <code>{tokens.map((token, index) => <span key={index} className={tokenColors[token.type]}>{token.value}</span>)}{'\n'}</code>
      </pre>
      <textarea id={id} value={value} readOnly={!onChange} disabled={disabled} aria-invalid={invalid} wrap="off"
        spellCheck={false} autoCapitalize="off" autoCorrect="off"
        className={`relative m-0 block min-h-72 w-full resize-y lg:min-h-96 overflow-auto rounded-xl bg-transparent caret-slate-100 outline-none selection:bg-sky-900/80 forced-colors:text-[CanvasText] ${editorText} ${showHighlights ? 'text-transparent' : 'text-slate-100'}`}
        onChange={event => onChange?.(event.currentTarget.value)}
        onScroll={event => {
          if (!highlight.current) return
          highlight.current.scrollTop = event.currentTarget.scrollTop
          highlight.current.scrollLeft = event.currentTarget.scrollLeft
        }} />
    </div>
  </div>
}
