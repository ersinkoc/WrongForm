import { createAiRuleTransaction, createBuilderStore, emptyOperators, explainRuleSource, invalidValidatorExpressions, managedValueExpression, newBuilderNode, newBuilderPage, nodeDropPosition, nodePosition, paletteLabel, planFieldKey, planFieldType, planNodeProperties, planPageFlow, readBuilderClipboard, repeatedFields, ruleFields, ruleReferences, fieldRuleOp, scoreSources, sectionGroupPosition, sensitiveTextFields, siblingDropTarget, textSchema, validateFieldRule, validateValueExpression, validatorsForField, validPrintLabel, writeBuilderClipboard } from '@wrongform/builder-core'
import type { AiRuleProposal, AiRuleRequest, AiTranslationProposal, AiTranslationRequest, BuilderDraft, BuilderField, BuilderValidator, FormSchema, LogicGraphNode, Node, NodeDropTarget, NodeId, NodeRegistry, Op, PageId, PreviewScenario, SelectionMode, TransportFailure, WebSocketBuilderTransport } from '@wrongform/builder-core'
import { packBlockSelection, planBlockDetach, planBlockInsertion, planBlockUpdate } from '@wrongform/builder-core'
import type { BlockCatalogEntry, KeyRename } from '@wrongform/builder-core'
import type { BuilderPanelDef, BuilderPanelProps } from '@wrongform/plugin-sdk/client'
import { createDesignEngine, FormView } from '@wrongform/renderer'
import type { ClientFieldRegistry, FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, CheckIcon, ChevronEndIcon, CloseIcon, CommentIcon, Dialog, FileIcon, GridIcon, IconButton, LayersIcon, PulseIcon, Select, Tabs, UsersIcon } from '@wrongform/ui'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AiChat } from './ai/chat.js'
import type { AiConversationActions, LoadAiConversation, RequestAiChat } from './ai/chat.js'
import type { AiDraftBlock, SubmitAiReview } from './ai/draft-review.js'
import { AiEditCommand } from './ai/edit-command.js'
import type { RequestAiEdit } from './ai/edit-command.js'
import { BlockLibrary } from './blocks/block-library.js'
import type { BlockLibraryConnection } from './blocks/block-library.js'
import { LinkedBlock } from './blocks/linked-block.js'
import { CanvasDragProvider, CanvasPaper, DesignCanvas } from './canvas.js'
import { CommentPanel } from './comments/comment-panel.js'
import type { CommentAnchor } from './comments/comment-panel.js'
import { useFormComments } from './comments/use-comment-data.js'
import { DraftCheck } from './draft-check.js'
import { FieldDataKey } from './field-key.js'
import { FieldActions, Inspector, Tools } from './field-panels.js'
import type { DatasetLoader } from './dataset-binding.js'
import type { FieldAction } from './field-panels.js'
import type { FieldSpan } from './field-resize.js'
import { FieldTypeSettings } from './field-type.js'
import { FormSettings } from './form-settings.js'
import type { NotificationDirectoryLoader } from './notification-settings.js'
import { languageName } from './language-name.js'
import { Suggestions } from './lint-panel/suggestions.js'
import type { AiSuggestionReviewOptions } from './lint-panel/ai-review.js'
import type { LoadBuilderSuggestions } from './lint-panel/suggestions.js'
import { LogicGraphView } from './logic-graph/graph-view.js'
import type { OutlineEntry } from './outline.js'
import type { BuilderMediaLibrary } from './media-picker.js'
import { PageSettings } from './page-settings.js'
import { PageStrip } from './page-strip.js'
import { PluginPanelTabs } from './plugin-panels.js'
import { PreviewFlow } from './preview-flow.js'
import { createPreviewUploads } from './preview-uploads.js'
import { PreviewScenarios } from './preview-scenarios.js'
import { PreviewVisibility } from './preview-visibility.js'
import { Publication } from './publication.js'
import { PrintLayout } from './print-view/print-layout.js'
import type { LoadDraftPrintPreview } from './print-view/raster-preview.js'
import type { LoadPrintTemplates } from './print-view/print-template.js'
import { FieldLogic } from './rule-panel.js'
import { ValidationSettings } from './validation-settings.js'
import styles from './builder.module.css'

export interface BuilderProps {
  readonly title: string
  readonly backHref: string
  readonly draft: BuilderDraft
  readonly transport: WebSocketBuilderTransport
  readonly registry: NodeRegistry
  readonly engineRegistry: Parameters<typeof createDesignEngine>[1]
  readonly fieldRegistry: ClientFieldRegistry
  readonly fields: readonly BuilderField[]
  readonly validators?: readonly BuilderValidator[]
  readonly panels?: readonly BuilderPanelDef<BuilderPanelProps>[]
  readonly blockLibrary?: BlockLibraryConnection
  readonly media?: BuilderMediaLibrary
  readonly loadNotificationDirectory?: NotificationDirectoryLoader
  readonly loadDatasets?: DatasetLoader
  readonly loadSuggestions?: LoadBuilderSuggestions
  readonly requestAiFormReview?: AiSuggestionReviewOptions['request']
  readonly scenarioScope?: string
  readonly canEdit: boolean
  readonly requestAiTranslations?: (input: AiTranslationRequest, signal: AbortSignal) => Promise<AiTranslationProposal>
  readonly requestAiRule?: (input: AiRuleRequest, signal: AbortSignal) => Promise<AiRuleProposal>
  readonly requestAiEdit?: RequestAiEdit
  readonly requestAiChat?: RequestAiChat
  readonly loadAiConversation?: LoadAiConversation
  readonly aiConversations?: AiConversationActions
  readonly aiSettingsHref?: string
  readonly canComment?: boolean
  readonly canPublish: boolean
  readonly published?: boolean
  readonly publicationShareHref?: string
  readonly locale: string
  readonly t: FormViewProps['t']
  readonly translatePreview?: (locale: string) => FormViewProps['t']
  readonly loadPrintPreview?: LoadDraftPrintPreview
  readonly loadPrintTemplates?: LoadPrintTemplates
  readonly printDesignerHref?: string
  readonly draftPreviewHref?: string
}

const noData = async () => []
const compactQuery = '(max-width: 62rem)'
const dockedPanel = 'sticky top-(--editor-toolbar-height) h-[calc(var(--wf-editor-available-height,100dvh)-var(--editor-toolbar-height))] self-start overflow-auto overscroll-contain [scrollbar-width:thin]'
const textControls = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
const previewWidths = { phone: '390px', tablet: '768px', desktop: '100%' } as const
type PreviewWidth = keyof typeof previewWidths
type Drawer = 'palette' | 'inspector'

function compactMode() { return window.matchMedia(compactQuery).matches }
function subscribeCompact(listener: () => void) {
  const query = window.matchMedia(compactQuery)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

function clipboardAvailable(event: ClipboardEvent) {
  return !event.defaultPrevented && event.target instanceof Element
    && !event.target.closest(`${textControls}, [role="dialog"], [role="menu"], [role="listbox"]`)
    && (document.getSelection()?.isCollapsed ?? true)
}

function nodesOnPage(schema: FormSchema, children: readonly NodeId[], depth = 0): OutlineEntry[] {
  return children.flatMap(id => {
    const node = schema.nodes[id]
    if (!node) return []
    const item = { node, depth }
    return 'children' in node ? [item, ...nodesOnPage(schema, node.children, depth + 1)] : [item]
  })
}

export function Builder({ title, backHref, draft, transport, registry, engineRegistry, fieldRegistry, fields, validators, panels, blockLibrary, media, loadNotificationDirectory, loadDatasets, loadSuggestions, requestAiFormReview, scenarioScope, canEdit, requestAiTranslations, requestAiRule, requestAiEdit, requestAiChat, loadAiConversation, aiConversations, aiSettingsHref, canComment = false, canPublish, published = false, publicationShareHref, locale, t, translatePreview, loadPrintPreview, loadPrintTemplates, printDesignerHref, draftPreviewHref }: BuilderProps) {
  const [notice, setNotice] = useState<'rejected' | 'history' | null>(null)
  const [failure, setFailure] = useState<TransportFailure | null>(null)
  const [publishedDuringSession, setPublishedDuringSession] = useState(false)
  const [insertedBlock, setInsertedBlock] = useState<{ name: string; keyRenames: readonly KeyRename[] }>()
  const [blockEpoch, bumpBlockEpoch] = useState(0)
  const [store] = useState(() => createBuilderStore({ ...draft, registry,
    onRejected: () => setNotice('rejected'), onHistoryConflict: () => setNotice('history'), onSyncError: setFailure,
  }))
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const members = useSyncExternalStore(transport.subscribePresence, transport.getPresence, transport.getPresence)
  const comments = useFormComments(transport)
  const commentNodes = useMemo(() => new Map(Object.entries(comments.counts.nodes).map(([id, count]) => [id as NodeId, count])),
    [comments.counts.nodes])
  const [commentAnchor, setCommentAnchor] = useState<CommentAnchor>()
  const commentOrigin = useRef<HTMLElement | null>(null)
  const commentButton = useRef<HTMLButtonElement>(null)
  const compact = useSyncExternalStore(subscribeCompact, compactMode, () => false)
  const { schema, pending, recovery, selection } = snapshot
  const [requestedPage, setPage] = useState<PageId | null>(null)
  const [mode, setMode] = useState<'design' | 'logic' | 'preview' | 'print'>('design')
  const [flow, setFlow] = useState(false)
  const [previewWidth, setPreviewWidth] = useState<PreviewWidth>('desktop')
  const [requestedPreviewLanguage, setPreviewLanguage] = useState<string>()
  const [previewRun, bumpPreviewRun] = useState(0)
  const [previewValues, setPreviewValues] = useState<PreviewScenario['values']>()
  const [drawer, setDrawer] = useState<Drawer | null>(null)
  const [outline, setOutline] = useState(false)
  const [leftPanel, setLeftPanel] = useState('base')
  const [rightPanel, setRightPanel] = useState('base')
  const [referencedField, setReferencedField] = useState<NodeId>()
  const editorRef = useRef<HTMLElement>(null)
  const toolbarRef = useRef<HTMLElement>(null)
  const focusReturn = useRef<HTMLElement | null>(null)
  const canvasRef = useRef<HTMLElement>(null)
  const toolsRef = useRef<HTMLElement>(null)
  const dialogContent = useRef<HTMLDivElement>(null)
  const inspectorTitle = useRef<HTMLHeadingElement>(null)
  const drawerClose = useRef<HTMLButtonElement>(null)
  const page = schema.pages.find(item => item.id === requestedPage) ?? schema.pages[0]
  const pageId = page?.id
  const pageNodes = useMemo(() => nodesOnPage(schema, page?.children ?? []), [schema, page])
  const layoutNodes = useMemo(() => pageNodes.map(({ node }) => node), [pageNodes])
  const pageIds = useMemo(() => schema.pages.map(({ id }) => id), [schema.pages])
  const selected = selection.length === 1 ? pageNodes.find(({ node }) => node.id === selection[0])?.node : undefined
  const selectedIds = useMemo(() => new Set(selection), [selection])
  const presence = useMemo(() => {
    const active = new Map<NodeId, string[]>()
    for (const member of members.slice(1)) for (const id of member.selection) {
      active.set(id, [...active.get(id) ?? [], member.displayName])
    }
    return active
  }, [members])
  const localeOfForm = schema.settings.defaultLocale
  const languages = schema.settings.locales
  const previewLanguage = languages.find(language => language === requestedPreviewLanguage) ?? localeOfForm
  const previewText = translatePreview?.(previewLanguage) ?? t
  const engineLocale = mode === 'preview' ? previewLanguage : localeOfForm
  const { engine, uploads } = useMemo(() => ({
    engine: createDesignEngine(schema, engineRegistry, {
      now: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', locale: engineLocale,
    }, mode === 'preview' ? previewValues : undefined),
    uploads: createPreviewUploads(),
  }), [schema, engineRegistry, engineLocale, mode, flow, previewRun, previewValues])
  const mediaPreview = media && { loadMedia: media.preview }
  const offline = failure?.code === 'offline' && pending.length > 0
  const fatal = failure !== null && failure.code !== 'offline'
  const edit = canEdit && !fatal
  const draftBlocked: AiDraftBlock = fatal || recovery.length ? 'unavailable' : offline ? 'offline' : pending.length ? 'pending' : undefined
  const submitAiReview: SubmitAiReview = (tx, onSettled) => {
    const queued = store.submitAiProposal(tx, onSettled)
    if (queued) setNotice(null)
    return queued
  }
  const sectionField = fields.find(field => field.kind === 'section')
  const groupEnabled = edit && Boolean(sectionField && sectionGroupPosition(schema, selection))

  useEffect(() => store.connect(transport), [store, transport])
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    const editor = editorRef.current
    if (!toolbar || !editor) return
    const measure = () => editor.style.setProperty('--editor-toolbar-height', `${toolbar.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(toolbar, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])
  useEffect(() => { transport.setPresence({ selection, view: mode === 'print' ? 'preview' : mode, ...(pageId && { pageId }) }) }, [transport, selection, mode, pageId])
  useEffect(() => {
    if (!pending.length) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => { window.removeEventListener('beforeunload', warn) }
  }, [pending.length])
  const onShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || !(event.target instanceof Element)
      || event.target.closest(`${textControls}, [role="menu"], [role="listbox"], [data-dragging]`)) return
    const modal = event.target.closest('[role="dialog"]')
    if (modal && modal !== dialogContent.current) return
    const key = event.key.toLowerCase()
    const command = event.metaKey || event.ctrlKey
    if (event.altKey) {
      const card = event.target.closest<HTMLElement>('[data-node-id], [data-outline-node]')
      const focused = card?.dataset.nodeId ?? card?.dataset.outlineNode
      if (!command && !event.shiftKey && selected && selected.id === focused && (key === 'arrowup' || key === 'arrowdown')) {
        event.preventDefault()
        if (!event.repeat) {
          const target = siblingDropTarget(store.getSnapshot().schema, selected.id, key === 'arrowup' ? -1 : 1)
          if (target) move(selected.id, target)
        }
      }
      return
    }
    if (key === '/' && !modal && !command && !event.shiftKey) {
      event.preventDefault()
      if (!event.repeat) {
        setOutline(false)
        setLeftPanel('base')
        if (compactMode()) showDrawer('palette')
        else requestAnimationFrame(() => toolsRef.current?.querySelector<HTMLInputElement>('[data-field-search]')?.focus())
      }
      return
    }
    if (selected && !event.shiftKey && ((command && key === 'd') || (!command && key === 'delete'))) {
      event.preventDefault()
      if (!event.repeat) {
        if (!command && event.target.closest('[data-node-id]')?.getAttribute('data-node-id') === selected.id) {
          inspectorTitle.current?.focus()
        }
        actOnField(command ? 'duplicate' : 'remove')
      }
      return
    }
    if (!command) return
    if (key === 'g' && !event.shiftKey && groupEnabled) {
      event.preventDefault()
      if (!event.repeat) groupSelection()
      return
    }
    const redo = key === 'y' || (key === 'z' && event.shiftKey)
    if (redo && store.canRedo()) { event.preventDefault(); store.redo() }
    else if (key === 'z' && !event.shiftKey && store.canUndo()) { event.preventDefault(); store.undo() }
  })
  const onCopy = useEffectEvent((event: ClipboardEvent) => {
    if (!event.clipboardData || !clipboardAvailable(event) || !selection.length) return
    const payload = store.copy()
    if (!payload.fragment.rootIds.length) return
    writeBuilderClipboard(event.clipboardData, payload, localeOfForm)
    event.preventDefault()
  })
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (!event.clipboardData || !clipboardAvailable(event) || !pageId) return
    const payload = readBuilderClipboard(event.clipboardData)
    const destination = store.getSnapshot().schema.pages.find(item => item.id === pageId)
    if (!payload || !destination) return
    event.preventDefault()
    setNotice(null)
    store.paste(payload, { page: pageId }, destination.children.length, { selectInserted: true, label: t('builder.pasteFields') })
  })
  useEffect(() => {
    if (!edit || mode !== 'design') return
    const shortcut = (event: KeyboardEvent) => onShortcut(event)
    const copy = (event: ClipboardEvent) => onCopy(event)
    const paste = (event: ClipboardEvent) => onPaste(event)
    window.addEventListener('keydown', shortcut)
    window.addEventListener('copy', copy)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', shortcut)
      window.removeEventListener('copy', copy)
      window.removeEventListener('paste', paste)
    }
  }, [edit, mode])

  function showDrawer(view: Drawer) {
    if (view === 'palette') setLeftPanel('base')
    else setRightPanel('base')
    const active = document.activeElement
    if (!drawer && active instanceof HTMLElement) focusReturn.current = active
    setDrawer(view)
  }

  function pick(id: NodeId, selectionMode: SelectionMode = 'replace') {
    store.select([id], selectionMode)
    if (edit && compactMode() && selectionMode === 'replace') showDrawer('inspector')
  }

  function pickFromOutline(id: NodeId, selectionMode: SelectionMode) {
    pick(id, selectionMode)
    if (!compactMode()) canvasRef.current?.querySelector(`[data-node-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' })
  }

  function save(ops: readonly Op[], description: string) {
    if (!edit) return
    setNotice(null)
    store.dispatch(ops, { label: description })
  }

  function actOnField(action: FieldAction) {
    if (!edit || !selected) return
    if (action === 'duplicate') {
      setNotice(null)
      store.duplicate(selected.id, { label: t('builder.duplicateField') })
    } else {
      save([{ kind: 'node.delete', nodeId: selected.id }], t('builder.removeField'))
    }
  }

  function groupSelection() {
    if (!edit || !sectionField) return
    const current = store.getSnapshot()
    const position = sectionGroupPosition(current.schema, current.selection)
    if (!position) return
    const node = newBuilderNode(sectionField, localeOfForm)
    const members = position.members.map<Op>((nodeId, index) => ({ kind: 'node.move', nodeId, parent: { node: node.id }, index }))
    save([{ kind: 'node.insert', parent: position.parent, index: position.index, node, descendants: [] }, ...members],
      t('builder.groupFields'))
    store.select([node.id])
    setDrawer(null)
    requestAnimationFrame(() => { focusField(node.id) })
  }

  function add(field: BuilderField, target?: NodeDropTarget) {
    if (!edit || !page) return
    const current = store.getSnapshot().schema
    const position = nodeDropPosition(current, target ?? { container: { page: page.id } })
    if (!position) return
    const node = newBuilderNode(field, localeOfForm)
    save([{ kind: 'node.insert', ...position, node, descendants: [] }],
      t('builder.addField', { field: paletteLabel(field.label, locale) }))
    store.select([node.id])
    setDrawer(null)
  }

  function addFromPalette(field: BuilderField) {
    const group = selected && ('children' in selected ? selected : pageNodes.find(({ node }) =>
      'children' in node && node.children.includes(selected.id))?.node)
    add(field, field.kind === 'section' || !group ? undefined : { container: { node: group.id } })
  }

  function packSelection(blockId?: string) {
    const current = store.getSnapshot()
    return packBlockSelection(current.schema, current.selection, registry, blockId).data
  }

  function canInsertBlock(block: BlockCatalogEntry) {
    return block.fragment.rootIds.length > 0 && Object.values(block.fragment.nodes).every(node => registry(node.type, node.typeVersion)?.kind === node.kind)
  }

  function insertBlock(block: BlockCatalogEntry) {
    const current = store.getSnapshot()
    if (!edit || !pageId || !canInsertBlock(block)) return false
    const target = current.selection.length === 1 ? current.schema.nodes[current.selection[0]!] : undefined
    const position = nodeDropPosition(current.schema, { container: target && 'children' in target ? { node: target.id } : { page: pageId } })
    if (!position) return false
    const plan = planBlockInsertion(current.schema, block, position.parent, position.index, registry)
    if (!plan.success) return false
    const name = paletteLabel(block.label, locale)
    save(plan.data.ops, t('builder.blockInsertName', { name }))
    const next = store.getSnapshot().schema
    const roots = plan.data.ops.flatMap(op => op.kind === 'node.insert' && next.nodes[op.node.id] ? [op.node.id] : [])
    if (!roots.length) return false
    store.select(roots)
    setInsertedBlock({ name, keyRenames: plan.data.keyRenames })
    return true
  }

  function choosePage(id: PageId) { setPage(id); store.select([]) }

  function locate(id: NodeId) {
    const owner = schema.pages.find(item => nodesOnPage(schema, item.children).some(({ node }) => node.id === id))
    if (!owner) return
    setPage(owner.id)
    store.select([id])
  }

  function focusField(id: NodeId) {
    const frame = canvasRef.current?.querySelector(`[data-node-id="${CSS.escape(id)}"]`)
    const field = frame?.querySelector<HTMLButtonElement>('button[aria-pressed]') ?? inspectorTitle.current
    field?.focus()
    return Boolean(field)
  }

  function addPage() {
    const next = newBuilderPage()
    const ops: Op[] = []
    if (schema.settings.mode === 'single') ops.push({ kind: 'form.set', path: ['settings', 'mode'], value: 'wizard' })
    ops.push({ kind: 'page.insert', index: schema.pages.length, page: next })
    save(ops, t('builder.addPage'))
    choosePage(next.id)
  }

  const label = (node: Node) => node.label ? paletteLabel(node.label, localeOfForm) : 'key' in node ? node.key : t('form.group')
  function resize(id: NodeId, span: FieldSpan) {
    const schema = store.getSnapshot().schema
    const node = schema.nodes[id]
    const currentPage = schema.pages.find(item => item.id === pageId)
    if (!node || node.layout.span === span || !currentPage ||
        !nodesOnPage(schema, currentPage.children).some(({ node }) => node.id === id)) return
    save([{ kind: 'node.set', nodeId: id, path: ['layout', 'span'], value: span }], t('builder.resizeField', { field: label(node) }))
  }

  function move(nodeId: NodeId, target: NodeDropTarget, focusOutline = false) {
    if (!edit || !page) return
    const current = store.getSnapshot().schema
    const node = current.nodes[nodeId]
    const from = nodePosition(current, nodeId)
    const position = nodeDropPosition(current, target, nodeId)
    if (!node || !from || !position) return
    const previousParent = 'page' in from.parent ? from.parent.page : from.parent.node
    const nextParent = 'page' in position.parent ? position.parent.page : position.parent.node
    save([{ kind: 'node.move', nodeId, ...position }], t('builder.moveField', { field: label(node) }))
    if (previousParent !== nextParent || focusOutline) {
      if ('page' in position.parent && position.parent.page !== page.id) setPage(position.parent.page)
      store.select([nodeId])
      requestAnimationFrame(() => {
        const handle = focusOutline && toolsRef.current?.querySelector<HTMLButtonElement>(
          `[data-outline-node="${CSS.escape(nodeId)}"] [data-drag-handle]`,
        )
        if (handle) handle.focus()
        else focusField(nodeId)
      })
    }
  }

  function movePage(id: string, target: string) {
    const ordered = store.getSnapshot().schema.pages
    const source = ordered.findIndex(item => item.id === id)
    const index = ordered.findIndex(item => item.id === target)
    const page = ordered[source]
    if (!page || index < 0) return
    const title = page.title?.[localeOfForm] || t('builder.page', { number: source + 1 })
    save([{ kind: 'page.move', pageId: page.id, index }], t('builder.movePage', { page: title }))
    requestAnimationFrame(() => canvasRef.current?.querySelector<HTMLButtonElement>(
      `[data-page-drag-handle="${CSS.escape(id)}"]`,
    )?.focus({ preventScroll: true }))
  }

  const tools = (drag = false) => <Tools fields={fields} locale={locale} schema={schema} page={page} selected={selectedIds}
    label={label} add={addFromPalette} pick={pickFromOutline} edit={edit} drag={drag} outline={outline} onOutline={setOutline} t={t} />
  const leftPanels = edit ? panels?.filter(panel => panel.area === 'left') ?? [] : []
  const rightPanels = edit ? panels?.filter(panel => panel.area === 'right') ?? [] : []
  const panelScope = { schema, ...(pageId && { pageId }), selection, locale }
  const panelLabels = { label: t('builder.pluginPanels'), unavailable: t('builder.pluginPanelUnavailable') }
  const palettePanel = (drag = false) => <PluginPanelTabs items={leftPanels} selected={leftPanel} onSelect={setLeftPanel}
    scope={panelScope} defaultLabel={t('builder.tools')} {...panelLabels}>{tools(drag)}</PluginPanelTabs>
  const inspectorPanel = () => <PluginPanelTabs items={rightPanels} selected={rightPanel} onSelect={setRightPanel}
    scope={panelScope} defaultLabel={t('builder.inspector')} {...panelLabels}>{inspector()}</PluginPanelTabs>
  const catalogField = selected && fields.find(field => field.id === selected.type && field.version === selected.typeVersion)
  const properties = catalogField?.properties
  const definition = selected && registry(selected.type, selected.typeVersion)
  const references = useMemo(() => selected && ruleFields(schema, selected.id, engineRegistry), [schema, selected, engineRegistry])
  const availableValidators = useMemo(() => selected?.kind === 'field' && validators
    ? validatorsForField(selected, validators, engineRegistry, repeatedFields(schema).has(selected.id))
    : [], [selected, validators, engineRegistry, schema])
  const emptyChecks = emptyOperators.filter(operator => engineRegistry.functions.has(operator))
  const validation = selected?.kind === 'field' && (availableValidators.length > 0 || Boolean(selected.validations?.length))
    ? <ValidationSettings node={selected} validators={availableValidators} locale={localeOfForm} t={t}
      references={() => ruleReferences(store.getSnapshot().schema, selected.id, engineRegistry)} highlightReference={setReferencedField}
      visual={{ fields: references || [], emptyChecks }}
      checkExpressions={(rules, index) => invalidValidatorExpressions(store.getSnapshot().schema, selected.id, rules, index, engineRegistry)}
      save={(previous, next, description) => {
        const current = store.getSnapshot().schema.nodes[selected.id]
        if (!edit || current?.kind !== 'field' || current.type !== selected.type || current.typeVersion !== selected.typeVersion
          || JSON.stringify(current.validations ?? []) !== JSON.stringify(previous)) return false
        if (JSON.stringify(previous) !== JSON.stringify(next)) save([next.length > 0
          ? { kind: 'node.set', nodeId: selected.id, path: ['validations'], value: [...next] }
          : { kind: 'node.unset', nodeId: selected.id, path: ['validations'] }], description)
        return true
      }} />
    : null
  const logic = selected && references && <FieldLogic logic={selected.logic} printHidden={selected.print?.hidden} fields={references} locale={localeOfForm}
    explain={source => explainRuleSource(source, schema, locale)}
    {...(edit && requestAiRule && { assistant: {
      revision: snapshot.rev, field: label(selected), unavailable: draftBlocked,
      ...(aiSettingsHref && { settingsHref: aiSettingsHref }),
      propose: (setting, instruction, signal) => requestAiRule({ nodeId: selected.id, setting, rev: store.getSnapshot().rev, instruction }, signal),
      apply(setting, proposal, description, settled) {
        const current = store.getSnapshot()
        if (current.rev !== proposal.rev || current.selection[0] !== selected.id || current.pending.length || current.recovery.length
          || validateFieldRule(current.schema, selected.id, setting, proposal.expression, engineRegistry)) return false
        return submitAiReview(createAiRuleTransaction(selected.id, setting, proposal, description), receipt => {
          settled(Boolean(receipt?.applied.length && !receipt.rejected.length))
        })
      },
    } })}
    {...(catalogField?.defaultValueExpression !== undefined && managedValueExpression(definition, selected.props) === undefined && { valueFormula: {
      source: selected.logic?.value ?? '',
      apply(value) {
        const error = validateValueExpression(store.getSnapshot().schema, selected.id, value, engineRegistry)
        if (!error) save([{ kind: 'node.set', nodeId: selected.id, path: ['logic', 'value'], value }], t('builder.saveValueFormula'))
        return error
      },
    } })}
    references={() => ruleReferences(store.getSnapshot().schema, selected.id, engineRegistry)}
    highlightReference={setReferencedField}
    emptyChecks={emptyChecks} t={t}
    apply={(setting, value, description) => {
      const current = store.getSnapshot().schema
      const error = validateFieldRule(current, selected.id, setting, value, engineRegistry)
      if (!error) {
        save([fieldRuleOp(selected.id, setting, value)], description)
      }
      return error
    }} />
  const checkPrintLabel = (node: NodeId, locale: string, value: string) =>
    validPrintLabel(store.getSnapshot().schema, node, locale, value, engineRegistry)
  const checkPropertyTranslation = (id: NodeId, property: string, locale: string, value: string) => {
    const current = store.getSnapshot().schema
    const node = current.nodes[id]
    const definition = node && registry(node.type, node.typeVersion)
    if (!node || !definition) return false
    const translated = textSchema.safeParse(node.props[property]).data
    if (!translated) return false
    const text = { ...translated }
    if (value) text[locale] = value
    else delete text[locale]
    const props = { ...node.props, [property]: text }
    return definition.propsSchema.safeParse(props).success
      && !('error' in planNodeProperties(current, id, props, definition, engineRegistry))
  }
  const inspector = () => <Inspector node={selected} label={selected ? label(selected) : ''} locale={localeOfForm}
    properties={properties} definition={definition} logic={logic} validation={validation} fieldData={engineRegistry.fieldData}
    sensitiveFieldOptions={properties?.some(property => property.kind === 'field-mapping')
      ? sensitiveTextFields(schema, engineRegistry).map(field => ({ value: field.id, label: label(field) || field.key }))
      : undefined}
    scoreSources={selected && properties?.some(property => property.kind === 'score-questions')
      ? scoreSources(schema, selected.id, engineRegistry).map(source => ({ ...source, label: label(source.node) || source.node.key }))
      : undefined}
    linkedBlock={selected?.blockRef && <LinkedBlock key={`linked-block/${selected.id}`} reference={selected.blockRef} t={t}
      load={blockLibrary?.load} epoch={blockEpoch} revision={snapshot.rev} pending={pending.length > 0}
      detach={() => {
        if (!edit) return
        const ops = planBlockDetach(store.getSnapshot().schema, selected.id)
        if (ops.length) save(ops, t('builder.blockDetach'))
      }} prepare={block => {
        const current = store.getSnapshot()
        if (current.pending.length) return { error: 'pending' }
        const plan = planBlockUpdate(current.schema, selected.id, block, registry, engineRegistry)
        return plan.success ? { revision: current.rev, ops: plan.data.ops } : { error: plan.error }
      }} apply={plan => {
        const current = store.getSnapshot()
        if (!edit || current.pending.length || current.rev !== plan.revision) return false
        setNotice(null)
        store.dispatch(plan.ops, { label: t('builder.blockUpdateTitle'), mode: 'exact' })
        return store.getSnapshot().pending.length > 0
      }} />}
    fieldType={selected?.kind === 'field' && <FieldTypeSettings field={selected} fields={fields} locale={locale} t={t}
      apply={(original, choice) => {
        const result = planFieldType(store.getSnapshot().schema, original, choice, registry, engineRegistry)
        if ('error' in result) return result.error
        if (result.ops.length) save(result.ops, t('builder.applyFieldType'))
        return null
      }} />}
    dataKey={selected && 'key' in selected && <FieldDataKey fieldKey={selected.key} published={published || publishedDuringSession} t={t}
      apply={(original, value) => {
        const result = planFieldKey(store.getSnapshot().schema, selected.id, original, value, engineRegistry)
        if ('error' in result) return result.error
        if (result.ops.length) save(result.ops, t('builder.saveDataKey'))
        return null
      }} />}
    references={() => ruleReferences(store.getSnapshot().schema, selected?.id, engineRegistry)} highlightReference={setReferencedField}
    planOptions={props => selected && definition ? planNodeProperties(store.getSnapshot().schema, selected.id, props, definition, engineRegistry) : { error: 'props' }}
    checkPrintLabel={value => selected ? checkPrintLabel(selected.id, localeOfForm, value) : false}
    save={save} {...(media && { media })} {...(loadDatasets && { loadDatasets })} t={t} />
  const actions = (compact: boolean) => <FieldActions enabled={edit && Boolean(selected)} act={actOnField} t={t}
    focusAfterRemove={() => (compact ? drawerClose.current : inspectorTitle.current)?.focus()} />
  const pageStrip = { pages: schema.pages, selected: pageId, locale: localeOfForm, choose: choosePage, t }

  function openDesignField(id: NodeId) {
    locate(id)
    setMode('design')
    if (!engine && compactMode() && edit) showDrawer('inspector')
    requestAnimationFrame(() => { focusField(id) })
  }

  function openGraphNode(node: LogicGraphNode) {
    if (node.kind === 'page') {
      choosePage(node.id)
      setMode('design')
      requestAnimationFrame(() => { canvasRef.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus() })
    }
    if (node.kind === 'field') {
      openDesignField(node.id)
    }
  }

  function commentAt(anchor: CommentAnchor) {
    commentOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setCommentAnchor(anchor)
  }

  function commentContext(anchor: CommentAnchor) {
    if (!anchor) return undefined
    if ('nodeId' in anchor) {
      const node = schema.nodes[anchor.nodeId]
      return node && label(node)
    }
    const index = schema.pages.findIndex(item => item.id === anchor.pageId)
    if (index < 0) return undefined
    const title = schema.pages[index]?.title
    return title && paletteLabel(title, localeOfForm) || t('builder.page', { number: index + 1 })
  }

  function followComment(anchor: NonNullable<CommentAnchor>) {
    setCommentAnchor(undefined)
    if ('nodeId' in anchor) {
      locate(anchor.nodeId)
      requestAnimationFrame(() => { focusField(anchor.nodeId) })
    } else {
      choosePage(anchor.pageId)
      requestAnimationFrame(() => { canvasRef.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus() })
    }
  }

  function restartPreview(values?: PreviewScenario['values']) {
    setPreviewValues(values)
    bumpPreviewRun(previous => previous + 1)
  }

  return <main className={styles.editor} aria-label={t('builder.title')} ref={editorRef}>
    <Tabs.Root value={mode} onValueChange={value => {
      setMode(value === 'preview' || value === 'logic' || value === 'print' ? value : 'design')
      if (value !== 'preview') setPreviewValues(undefined)
      setDrawer(null)
    }} className={styles.shell}>
      <header className={styles.toolbar} data-ai-chat={requestAiChat !== undefined || undefined} ref={toolbarRef}>
        <div className={styles.document}>
          <a href={backHref} className={styles.back} aria-label={t('builder.back')} title={t('builder.back')}>
            <ChevronEndIcon width={18} height={18} /><span>{t('builder.back')}</span>
          </a>
          <h1 title={title}>{title}</h1>
        </div>
        <Tabs.List className={styles.modeTabs} aria-label={t('builder.views')}>
          <Tabs.Trigger value="design"><GridIcon width={16} height={16} />{t('builder.design')}</Tabs.Trigger>
          <Tabs.Trigger value="logic"><PulseIcon width={16} height={16} />{t('builder.logicGraph')}</Tabs.Trigger>
          <Tabs.Trigger value="preview"><FileIcon width={16} height={16} />{t('builder.preview')}</Tabs.Trigger>
          <Tabs.Trigger value="print">{t('builder.printSettings')}</Tabs.Trigger>
        </Tabs.List>
        <div className={styles.toolbarActions}>
          {members.length > 1 && <span className={styles.people} aria-label={t('builder.online')}
            title={members.map(member => member.displayName).join(', ')}>
            <UsersIcon width={17} height={17} />{members.length}
          </span>}
          <p role="status" className={styles.saveState} data-waiting={Boolean(pending.length) || undefined}>
            {!pending.length && !fatal && canEdit && <CheckIcon width={14} height={14} />}
            {t(fatal ? 'builder.saveFailed' : offline ? 'builder.offline' : pending.length ? 'builder.saving' : canEdit ? 'builder.saved' : 'builder.readOnly')}
          </p>
          {edit && (mode === 'design' || mode === 'print') && <div className={styles.history} role="group" aria-label={t('builder.history')}>
            <IconButton label={t('builder.undo')} title={t('builder.undo')} onClick={store.undo} disabled={!store.canUndo()}>↶</IconButton>
            <IconButton label={t('builder.redo')} title={t('builder.redo')} onClick={store.redo} disabled={!store.canRedo()}>↷</IconButton>
          </div>}
          {canEdit && requestAiEdit && <AiEditCommand request={requestAiEdit}
            scope={{ selection, ...(pageId && { pageId }) }} registry={registry} engineRegistry={engineRegistry} fieldRegistry={fieldRegistry} t={t}
            {...(aiSettingsHref && { settingsHref: aiSettingsHref })}
            draftBlocked={draftBlocked} submit={submitAiReview} />}
          {requestAiChat && <AiChat request={requestAiChat} registry={registry} engineRegistry={engineRegistry} fieldRegistry={fieldRegistry}
            t={t} draftBlocked={draftBlocked} {...(pageId && { pageId })}
            {...(loadAiConversation && { load: loadAiConversation })}
            {...(aiConversations && { conversations: aiConversations })}
            {...(aiSettingsHref && { settingsHref: aiSettingsHref })} {...(canEdit && { submit: submitAiReview })} />}
          {canPublish && <Publication publish={transport.publishDraft} rev={snapshot.rev}
            disabled={pending.length > 0 || fatal || recovery.length > 0}
            onPublished={() => setPublishedDuringSession(true)}
            {...(publicationShareHref && { shareHref: publicationShareHref })}
            nodes={schema.nodes} retention={schema.settings.retention} label={label} locate={locate} focusField={focusField} t={t} />}
        </div>
      </header>

      {(notice || recovery.length > 0 || fatal) && <div className={styles.notice} role="alert">
        {t(recovery.length > 0 ? 'builder.recovery' : notice === 'history' ? 'builder.historyChanged' : notice ? 'builder.operationRejected' : 'builder.saveFailed')}
      </div>}

      <Tabs.Content value="design" className={styles.modePanel}>
        <CanvasDragProvider page={edit ? pageId : undefined} pages={pageIds} nodes={layoutNodes} fields={fields}
          add={add} move={move} movePage={movePage}>
          <div className={styles.workspace} data-readonly={!edit || undefined}>
            {!compact && <aside className={`${styles.tools} ${dockedPanel}`} aria-label={t('builder.tools')} ref={toolsRef}>{palettePanel(edit && Boolean(page))}</aside>}
            <section className={styles.canvas} aria-label={t('builder.canvas')} ref={canvasRef}>
              <div className={styles.canvasTop}>
                <PageStrip {...pageStrip} sortable={edit && schema.pages.length > 1} actions={edit && <>
                  {page && <PageSettings key={page.id} page={page} pages={schema.pages} shufflePages={schema.settings.shufflePages === true} wizard={schema.settings.mode === 'wizard'} locale={localeOfForm} save={save} t={t}
                    references={() => ruleReferences(store.getSnapshot().schema, undefined, engineRegistry)}
                    fields={() => ruleFields(store.getSnapshot().schema, undefined, engineRegistry) ?? []}
                    emptyChecks={emptyChecks}
                    highlightReference={setReferencedField} saveFlow={(original, draft) => {
                      const result = planPageFlow(store.getSnapshot().schema, page.id, original, draft, engineRegistry)
                      if ('error' in result) return result
                      if (result.ops.length) save(result.ops, t('builder.applyPageFlow'))
                      return null
                    }} />}
                  <IconButton label={t('builder.addPage')} onClick={addPage}><AddIcon width={17} height={17} /></IconButton>
                </>} />
                <div className={styles.canvasActions} role="group" aria-label={t('builder.tools')}>
                  {compact && <Button variant="secondary" onClick={() => showDrawer('palette')}>
                    <LayersIcon width={17} height={17} />{t('builder.tools')}
                  </Button>}
                  {compact && edit && (selected || rightPanels.length > 0) && <IconButton label={t('builder.inspector')} variant="secondary" onClick={() => showDrawer('inspector')}>
                    <FileIcon width={17} height={17} />
                  </IconButton>}
                  {groupEnabled && <Button variant="secondary" onClick={groupSelection} aria-keyshortcuts="Control+G Meta+G">
                    <LayersIcon width={17} height={17} />{t('builder.groupFields')}
                  </Button>}
                  {edit && page && blockLibrary && <BlockLibrary connection={blockLibrary} selectionCount={selection.length}
                    pack={packSelection} canInsert={canInsertBlock} insert={insertBlock} onSaved={() => bumpBlockEpoch(value => value + 1)} locale={locale} t={t} />}
                  {edit && <FormSettings schema={schema} latestSchema={() => store.getSnapshot().schema} label={label}
                    checkPrintLabel={checkPrintLabel} save={save} t={t} locale={locale}
                    {...(loadNotificationDirectory && { loadDirectory: loadNotificationDirectory })}
                    {...(requestAiTranslations && { responseAnalysisRegistry: engineRegistry, ai: {
                      schema, fields, revision: snapshot.rev, blocked: draftBlocked, request: requestAiTranslations, submit: submitAiReview,
                      ...(aiSettingsHref && { settingsHref: aiSettingsHref }),
                    } })}
                    scope={page && { page, position: schema.pages.indexOf(page) + 1, nodes: pageNodes, fields, checkProperty: checkPropertyTranslation }} />}
                  <Button ref={commentButton} variant="secondary" aria-label={t('builder.comments')}
                    aria-description={comments.counts.total ? t('builder.commentOpenCount', { count: comments.counts.total }) : undefined}
                    onClick={() => commentAt(selected ? { nodeId: selected.id } : pageId ? { pageId } : null)}>
                    <CommentIcon width={17} height={17} />{t('builder.comments')}
                    {comments.counts.total > 0 && <span className="font-mono text-xs" aria-hidden="true">
                      {comments.counts.total}
                    </span>}
                  </Button>
                  {(loadSuggestions || (edit && requestAiFormReview)) && <Suggestions schema={schema} fields={fields} locate={locate} focusField={focusField}
                    choosePage={choosePage} label={label} locale={locale} t={t}
                    {...(loadSuggestions && { load: loadSuggestions })}
                    {...(edit && requestAiFormReview && { ai: {
                      revision: snapshot.rev, blocked: draftBlocked, request: requestAiFormReview, submit: submitAiReview,
                      ...(aiSettingsHref && { settingsHref: aiSettingsHref }),
                    } })} />}
                  <DraftCheck check={transport.checkDraft} rev={snapshot.rev} pending={pending.length > 0}
                    nodes={schema.nodes} label={label} locate={locate} focusField={focusField} t={t} />
                </div>
              </div>
              {insertedBlock && <div className="mx-3 mb-2 flex min-w-0 items-start justify-between gap-2 rounded-lg border border-(--wf-color-border) bg-(--wf-color-surface) px-3 py-2 sm:mx-5">
                <div role="status" className="grid min-w-0 gap-1 text-sm [overflow-wrap:anywhere]">
                  <strong className="font-medium">{t('builder.blockInserted', { name: insertedBlock.name })}</strong>
                  {insertedBlock.keyRenames.length > 0 && <span className="text-(--wf-color-muted)">
                    {t('builder.blockRenamedKeys')} · {insertedBlock.keyRenames.map(({ from, to }) => `${from} → ${to}`).join(', ')}
                  </span>}
                </div>
                <IconButton label={t('settings.close')} variant="ghost" onClick={() => setInsertedBlock(undefined)}><CloseIcon width={15} height={15} /></IconButton>
              </div>}
              <CanvasPaper pageId={edit ? pageId : undefined} roots={page?.children ?? []} t={t}>
                {!engine && <p role="alert">{t('builder.previewFailed')}</p>}
                {engine && page && <DesignCanvas key={page.id} pageId={page.id} nodes={layoutNodes} label={label}
                  schema={schema} engine={engine} registry={fieldRegistry} mode="design" locale={localeOfForm} t={t}
                  uploads={uploads} dataSource={noData} {...mediaPreview} design={{ selected: selectedIds, presence, onSelect: pick, comments: commentNodes, onComments: id => commentAt({ nodeId: id }),
                    ...(referencedField && { referenced: referencedField }) }} edit={edit} resize={resize}
                  multiplePages={schema.pages.length > 1} />}
                {engine && !pageNodes.length && <div className={styles.blank}>
                  <span className={styles.blankIcon}><FileIcon width={26} height={26} /></span>
                  <p>{t(edit ? 'builder.addFirst' : 'builder.emptyOutline')}</p>
                  {edit && <Button onClick={() => showDrawer('palette')}><AddIcon width={17} height={17} />{t('builder.add')}</Button>}
                </div>}
              </CanvasPaper>
            </section>
            {!compact && edit && <aside className={`${styles.inspector} ${dockedPanel}`} aria-label={t('builder.inspector')}>
              <div className={styles.inspectorHeader}>
                <h2 tabIndex={-1} ref={inspectorTitle}>{t('builder.inspector')}</h2>{actions(false)}
              </div>
              {inspectorPanel()}
            </aside>}
          </div>
        </CanvasDragProvider>
      </Tabs.Content>

      <Tabs.Content value="print" className={styles.modePanel}>
        <PrintLayout title={title} schema={schema} interfaceLocale={locale} canEdit={edit} save={save} t={t} locate={openDesignField}
          {...(printDesignerHref && { designerHref: printDesignerHref })}
          {...(loadPrintTemplates && { loadTemplates: loadPrintTemplates })}
          {...(loadPrintPreview && { preview: { load: loadPrintPreview, rev: snapshot.rev, pending: pending.length > 0,
            ...(scenarioScope && { scenarioScope }) } })} />
      </Tabs.Content>

      <Tabs.Content value="logic" className={styles.modePanel}>
        <LogicGraphView schema={schema} registry={engineRegistry} locale={localeOfForm} selected={selected?.id ?? pageId} open={openGraphNode} t={t} />
      </Tabs.Content>

      {commentAnchor !== undefined && <CommentPanel anchor={commentAnchor} anchorName={commentContext}
        navigate={followComment} close={() => setCommentAnchor(undefined)} restoreFocus={() => {
          const origin = commentOrigin.current
          if (origin?.isConnected) origin.focus()
          else commentButton.current?.focus()
        }} transport={transport} canComment={canComment} locale={locale} epoch={comments.epoch} refresh={comments.refresh} t={t} />}

      <Tabs.Content value="preview" className={styles.modePanel}>
        <section className={styles.preview} aria-label={t('builder.preview')}>
          <div className={styles.previewTools}>
            <Button variant="secondary" onClick={() => setFlow(active => !active)}>
              {t(flow ? 'builder.inspectPages' : 'builder.testFlow')}
            </Button>
            {!flow && <PageStrip {...pageStrip} locale={previewLanguage} defaultLocale={localeOfForm} />}
            <div className={styles.deviceChoices} role="group" aria-label={t('builder.previewWidth')}>
              {(Object.keys(previewWidths) as PreviewWidth[]).map(width => <Button key={width} variant={previewWidth === width ? 'secondary' : 'ghost'}
                aria-pressed={previewWidth === width} onClick={() => setPreviewWidth(width)}>{t('builder.' + width)}</Button>)}
            </div>
            {languages.length > 1 && <Select value={previewLanguage} onValueChange={language => {
              setPreviewLanguage(language)
              setPreviewValues(undefined)
            }}
              triggerProps={{ 'aria-label': t('builder.previewLanguage'), className: 'max-w-full' }}
              options={languages.map(language => ({ value: language, label: languageName(language) }))} />}
            {scenarioScope && engine && <PreviewScenarios scope={scenarioScope} schema={schema} t={t} values={() => engine.getState().values} load={restartPreview} />}
            {engine && schema.pages.some(item => item.children.length > 0) && <PreviewVisibility schema={schema} engine={engine}
              registry={fieldRegistry} selected={selected?.id} t={t} />}
            <Button variant="ghost" onClick={() => restartPreview()}>{t('builder.resetPreview')}</Button>
            {draftPreviewHref && (draftBlocked
              ? <Button variant="secondary" disabled>{t('builder.openFullPreview')}</Button>
              : <a className={styles.fullPreviewLink} href={draftPreviewHref}>{t('builder.openFullPreview')}</a>)}
          </div>
          <div className={styles.paper + ' ' + styles.previewPaper} style={{ maxInlineSize: previewWidths[previewWidth] }}>
            {!engine && <p role="alert">{t('builder.previewFailed')}</p>}
            {engine && (flow ? <PreviewFlow schema={schema} engine={engine} registry={fieldRegistry}
              locale={previewLanguage} t={previewText} uploads={uploads} dataSource={noData} {...mediaPreview} />
              : page && <FormView schema={schema} engine={engine} registry={fieldRegistry} mode="fill" pageId={page.id}
                locale={previewLanguage} t={previewText} uploads={uploads} dataSource={noData} {...mediaPreview} />)}
          </div>
        </section>
      </Tabs.Content>
    </Tabs.Root>

    <Dialog.Root open={drawer !== null} onOpenChange={open => { if (!open) setDrawer(null) }}>
      <Dialog.Content className={styles.drawer} portalContainer={document.body} ref={dialogContent} aria-describedby={undefined}
        onOpenAutoFocus={event => {
          const input = dialogContent.current?.querySelector('input')
          if (input) { event.preventDefault(); input.focus() }
        }} onCloseAutoFocus={event => {
          event.preventDefault()
          if (focusReturn.current?.isConnected) focusReturn.current.focus()
        }}>
        <div className={styles.drawerHeader}>
          <Dialog.Title>{t(drawer === 'inspector' ? 'builder.inspector' : 'builder.tools')}</Dialog.Title>
          <div className={styles.drawerActions}>
            {drawer === 'inspector' && actions(true)}
            <Dialog.Close asChild><IconButton label={t('builder.closePanel')} ref={drawerClose}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
          </div>
        </div>
        {drawer === 'inspector' ? inspectorPanel() : palettePanel()}
      </Dialog.Content>
    </Dialog.Root>
  </main>
}
