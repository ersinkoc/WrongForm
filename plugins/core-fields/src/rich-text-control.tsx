import { LinkNode } from '@lexical/link'
import { ListItemNode, ListNode } from '@lexical/list'
import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin'
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin'
import { ListPlugin } from '@lexical/react/LexicalListPlugin'
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { $writeRichDocument } from './rich-document.js'
import { DocumentBinding, RichTextToolbar } from './rich-text-editor.js'
import { richDocSchema } from './types/richtext.js'
import type { RichDoc, RichRun, RichTextProps } from './types/richtext.js'
import { webAddress } from './types/url.js'

type RichField = FieldRendererProps<RichTextProps, RichDoc>

function Runs({ runs }: { readonly runs: readonly RichRun[] }) {
  return runs.map(({ text, bold, italic, href }, index) => {
    let formatted: ReactNode = text
    if (bold) formatted = <strong>{formatted}</strong>
    if (italic) formatted = <em>{formatted}</em>
    if (href) return <a key={index} href={href} target="_blank" rel="noreferrer">{formatted}</a>
    return <span key={index}>{formatted}</span>
  })
}

function ReadOnlyDocument({ field, document }: { readonly field: RichField; readonly document: RichDoc | null }) {
  return <div id={field.ids.input} role="textbox" aria-readonly="true" aria-multiline="true"
    aria-labelledby={field.ids.label} aria-describedby={field.control?.['aria-describedby']} aria-disabled={!field.state.enabled}
    tabIndex={field.mode === 'design' || !field.state.enabled ? -1 : 0}
    style={{ border: '1px solid var(--wf-color-border)', borderRadius: 'var(--wf-radius)', padding: 'var(--wf-space-3)',
      minBlockSize: '4rem', minInlineSize: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
    {document?.blocks.length ? document.blocks.map((block, index) => {
      if (block.kind === 'paragraph') return <p key={index}><Runs runs={block.runs} /></p>
      const List = block.ordered ? 'ol' : 'ul'
      return <List key={index}>{block.items.map((runs, item) => <li key={item}><Runs runs={runs} /></li>)}</List>
    }) : <span style={{ color: 'var(--wf-color-muted)' }}>{field.placeholder ?? field.t('form.richPlaceholder')}</span>}
  </div>
}

function EditableDocument({ field, document }: { readonly field: RichField; readonly document: RichDoc | null }) {
  const { ids, props, t } = field
  const placeholder = field.placeholder ?? t('form.richPlaceholder')
  const [config] = useState(() => ({
    namespace: 'WrongFormRichText',
    nodes: [ListNode, ListItemNode, LinkNode],
    editorState: () => $writeRichDocument(document),
    onError(error: Error) { throw error },
  }))
  return <LexicalComposer initialConfig={config}>
    <div style={{ border: '1px solid var(--wf-color-border)', borderRadius: 'var(--wf-radius)', minInlineSize: 0 }}>
      <RichTextToolbar marks={props.marks} t={t} />
      <div style={{ position: 'relative' }} onBlur={event => {
        if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) field.onBlur()
      }}>
        <RichTextPlugin ErrorBoundary={LexicalErrorBoundary} contentEditable={
          <ContentEditable id={ids.input} aria-labelledby={ids.label} aria-describedby={field.control?.['aria-describedby']}
            aria-invalid={field.control?.['aria-invalid']} aria-required={field.state.required} aria-multiline="true"
            aria-placeholder={placeholder} placeholder={<div aria-hidden="true" style={{
              position: 'absolute', insetBlockStart: 'var(--wf-space-3)', insetInlineStart: 'var(--wf-space-3)',
              color: 'var(--wf-color-muted)', pointerEvents: 'none',
            }}>{placeholder}</div>}
            style={{ minBlockSize: '7rem', padding: 'var(--wf-space-3)', overflowWrap: 'anywhere',
              outlineColor: 'var(--wf-color-focus)' }} />
        } />
      </div>
    </div>
    <DocumentBinding value={document} onChange={field.onChange} marks={props.marks} />
    <HistoryPlugin />
    {props.marks.includes('list') && <ListPlugin />}
    {props.marks.includes('link') && <LinkPlugin validateUrl={url => webAddress.safeParse(url).success} />}
  </LexicalComposer>
}

export function RichTextControl(field: RichField) {
  const document = richDocSchema.safeParse(field.value).data ?? null
  return field.mode === 'fill' && field.state.enabled && !field.state.readonly
    ? <EditableDocument field={field} document={document} />
    : <ReadOnlyDocument field={field} document={document} />
}
