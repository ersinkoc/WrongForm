import { $isLinkNode, $toggleLink } from '@lexical/link'
import { $isListNode, INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND, REMOVE_LIST_COMMAND } from '@lexical/list'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { $getRoot, $getSelection, $isRangeSelection, $setSelection, COMMAND_PRIORITY_HIGH, FORMAT_TEXT_COMMAND, PASTE_COMMAND, SKIP_DOM_SELECTION_TAG } from 'lexical'
import type { RangeSelection } from 'lexical'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Button, Field, IconButton, Input, Popover, Toolbar } from '@wrongform/ui'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { $readRichDocument, $writeRichDocument } from './rich-document.js'
import { richTextContent } from './types/richtext.js'
import type { RichDoc, RichTextProps } from './types/richtext.js'
import { webAddress } from './types/url.js'

type RichField = FieldRendererProps<RichTextProps, RichDoc>
const hydrate = 'wrongform:restore-document'
const toolbarEdit = 'wrongform:toolbar-edit'

export function DocumentBinding({ value, onChange, marks }: Pick<RichField, 'value' | 'onChange'> & { readonly marks: RichTextProps['marks'] }) {
  const [editor] = useLexicalComposerContext()
  const current = useRef(JSON.stringify(value))
  const publish = useEffectEvent((next: RichDoc | null) => onChange(next))

  useEffect(() => editor.registerUpdateListener(({ editorState, dirtyElements, dirtyLeaves, tags }) => {
    if (tags.has(hydrate) || !dirtyElements.size && !dirtyLeaves.size) return
    const document = editorState.read($readRichDocument)
    const value = richTextContent(document).trim() ? document : null
    const snapshot = JSON.stringify(value)
    if (snapshot === current.current) return
    current.current = snapshot
    publish(value)
  }), [editor])

  useEffect(() => {
    const snapshot = JSON.stringify(value)
    if (snapshot === current.current) return
    current.current = snapshot
    editor.update(() => $writeRichDocument(value), { tag: [hydrate, SKIP_DOM_SELECTION_TAG] })
  }, [editor, value])

  useEffect(() => {
    const unregisterFormat = editor.registerCommand(FORMAT_TEXT_COMMAND, format =>
      !(format === 'bold' || format === 'italic') || !marks.includes(format), COMMAND_PRIORITY_HIGH)
    const unregisterPaste = editor.registerCommand(PASTE_COMMAND, event => {
      event?.preventDefault()
      const selection = $getSelection()
      const text = event && 'clipboardData' in event ? event.clipboardData?.getData('text/plain') : undefined
      if (text && $isRangeSelection(selection)) selection.insertRawText(text)
      return true
    }, COMMAND_PRIORITY_HIGH)
    return () => { unregisterFormat(); unregisterPaste() }
  }, [editor, marks])

  return null
}

interface Format {
  bold: boolean
  italic: boolean
  list: 'bullet' | 'number' | ''
  hasSelection: boolean
  href: string
}

const noFormat: Format = { bold: false, italic: false, list: '', hasSelection: false, href: '' }

export function RichTextToolbar({ marks, t }: { readonly marks: RichTextProps['marks']; readonly t: RichField['t'] }) {
  const [editor] = useLexicalComposerContext()
  const [formats, setFormats] = useState(noFormat)
  const [linkOpen, setLinkOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [urlError, setUrlError] = useState(false)
  const latest = useRef<RangeSelection | null>(null)

  useEffect(() => editor.registerUpdateListener(({ editorState, tags }) => {
    if (tags.has(hydrate)) {
      latest.current = null
      setFormats(noFormat)
      return
    }
    const root = editor.getRootElement()
    if (!tags.has(toolbarEdit) && !root?.contains(root.ownerDocument.activeElement)) return
    editorState.read(() => {
      const selection = $getSelection()
      if (!$isRangeSelection(selection)) return
      latest.current = selection.clone()
      const node = selection.focus.getNode()
      const parent = node.getParent()
      const link = $isLinkNode(node) ? node : $isLinkNode(parent) ? parent : null
      let list: Format['list'] = ''
      for (let ancestor = parent; ancestor; ancestor = ancestor.getParent()) {
        if (!$isListNode(ancestor)) continue
        list = ancestor.getListType() === 'number' ? 'number' : 'bullet'
        break
      }
      const next = {
        bold: selection.hasFormat('bold'),
        italic: selection.hasFormat('italic'),
        list, hasSelection: !selection.isCollapsed(),
        href: link?.getURL() ?? '',
      }
      setFormats(previous => previous.bold === next.bold && previous.italic === next.italic && previous.list === next.list
        && previous.hasSelection === next.hasSelection && previous.href === next.href ? previous : next)
    })
  }), [editor])

  function selected(action: () => void) {
    editor.update(() => {
      const saved = latest.current
      if (saved) $setSelection(saved.clone())
      else if (!$isRangeSelection($getSelection())) $getRoot().selectEnd()
      action()
    }, { tag: [toolbarEdit, SKIP_DOM_SELECTION_TAG] })
  }

  function editLink(target: string | null) {
    const parsed = target === null ? null : webAddress.safeParse(target.trim()).data
    if (parsed === undefined) { setUrlError(true); return }
    selected(() => $toggleLink(parsed))
    setLinkOpen(false)
  }

  if (!marks.length) return null
  return <Toolbar.Root aria-label={t('form.richFormatting')} loop style={{
    display: 'flex', flexWrap: 'wrap', gap: 'var(--wf-space-1)', padding: 'var(--wf-space-1)',
    borderBlockEnd: '1px solid var(--wf-color-border)',
  }}>
    {marks.includes('bold') && <Toolbar.Button asChild><IconButton label={t('form.richBold')} aria-pressed={formats.bold}
      variant={formats.bold ? 'secondary' : 'ghost'} onMouseDown={event => event.preventDefault()}
      onClick={() => selected(() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold'))}><strong>B</strong></IconButton></Toolbar.Button>}
    {marks.includes('italic') && <Toolbar.Button asChild><IconButton label={t('form.richItalic')} aria-pressed={formats.italic}
      variant={formats.italic ? 'secondary' : 'ghost'} onMouseDown={event => event.preventDefault()}
      onClick={() => selected(() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic'))}><em>I</em></IconButton></Toolbar.Button>}
    {marks.includes('list') && <>
      <Toolbar.Button asChild><IconButton label={t('form.richBullets')} aria-pressed={formats.list === 'bullet'}
        variant={formats.list === 'bullet' ? 'secondary' : 'ghost'} onMouseDown={event => event.preventDefault()}
        onClick={() => selected(() => editor.dispatchCommand(formats.list === 'bullet' ? REMOVE_LIST_COMMAND : INSERT_UNORDERED_LIST_COMMAND, undefined))}>•</IconButton></Toolbar.Button>
      <Toolbar.Button asChild><IconButton label={t('form.richNumbered')} aria-pressed={formats.list === 'number'}
        variant={formats.list === 'number' ? 'secondary' : 'ghost'} onMouseDown={event => event.preventDefault()}
        onClick={() => selected(() => editor.dispatchCommand(formats.list === 'number' ? REMOVE_LIST_COMMAND : INSERT_ORDERED_LIST_COMMAND, undefined))}>1.</IconButton></Toolbar.Button>
    </>}
    {marks.includes('link') && <Popover.Root open={linkOpen} onOpenChange={open => {
      setLinkOpen(open)
      if (open) { setUrl(formats.href); setUrlError(false) }
    }}>
      <Popover.Trigger asChild><Toolbar.Button asChild><Button variant="ghost" disabled={!formats.hasSelection && !formats.href}
        onMouseDown={event => event.preventDefault()}>{t('form.richLink')}</Button></Toolbar.Button></Popover.Trigger>
      <Popover.Content align="start" aria-label={t('form.richLink')} portalContainer={document.body}>
        <form style={{ display: 'grid', gap: 'var(--wf-space-2)' }} onSubmit={event => {
          event.preventDefault()
          event.stopPropagation()
          editLink(url)
        }}>
          <Field label={t('form.richLinkAddress')} error={urlError ? t('form.richLinkInvalid') : undefined}>
            {control => <Input {...control} type="url" inputMode="url" value={url}
              onChange={event => { setUrl(event.currentTarget.value); setUrlError(false) }} />}
          </Field>
          <div style={{ display: 'flex', gap: 'var(--wf-space-1)' }}>
            <Button type="submit">{t('form.richLinkApply')}</Button>
            {formats.href && <Button variant="ghost" onClick={() => editLink(null)}>{t('form.richLinkRemove')}</Button>}
          </div>
        </form>
      </Popover.Content>
    </Popover.Root>}
  </Toolbar.Root>
}
