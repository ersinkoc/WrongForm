import type { FormState, NodeState, ValuePath } from '@wrongform/engine'
import { sectionPropsSchema } from '@wrongform/schema'
import type { FieldNode, Node, NodeId, PageId, Text } from '@wrongform/schema'
import { memo } from 'react'
import type { ReactNode } from 'react'
import { DesignNodeFrame } from './design/node-frame.js'
import { authoredMediaId, FormMediaView } from './form-media-view.js'
import { FieldShell } from './field-shell.js'
import type { FormViewProps } from './form-view.js'
import { Grid } from './grid.js'
import { RepeatView } from './repeat-view.js'
import { SectionView } from './section-view.js'
import styles from './renderer.module.css'

const designState: NodeState = { visible: true, enabled: false, required: false, readonly: true, value: null, issues: [] }

interface Scope {
  readonly options: FormViewProps
  readonly snapshot: FormState
  readonly row: ValuePath
  readonly pageId: PageId
}

function nodeInstance(id: NodeId, row: ValuePath) {
  return row.length ? `${id}@${row.join('.')}` : id
}

interface NodeListProps extends Scope {
  readonly ids: readonly NodeId[]
}

function staticFieldText(node: FieldNode, defaultLocale: string): boolean {
  if (!node.label?.[defaultLocale] || Object.values(node.label).some(label => !label)) return false
  return [node.label, node.description, node.help, node.placeholder].every(text =>
    !text || Object.values(text).every(translation => !translation.includes('{{')))
}

function sameRowFields(previous: NodeListProps, next: NodeListProps): boolean {
  if (previous.options !== next.options || !next.row.length || next.options.mode === 'design') return false
  if (previous.row.length !== next.row.length || previous.row.some((part, index) => part !== next.row[index])) return false
  if (previous.ids.length !== next.ids.length || previous.ids.some((id, index) => id !== next.ids[index])) return false
  return next.ids.every(id => {
    const node = next.options.schema.nodes[id]
    // Field templates and validation messages can refer to values outside this row.
    if (node?.kind !== 'field' || !staticFieldText(node, next.options.schema.settings.defaultLocale)) return false
    const key = nodeInstance(id, next.row)
    const state = next.snapshot.nodes.get(key)
    return state === previous.snapshot.nodes.get(key) && !state?.issues.length
  })
}

export const NodeList = memo(function NodeList({ ids, ...scope }: NodeListProps) {
  const { options, snapshot, row } = scope
  const items = ids.flatMap(id => {
    const node = options.schema.nodes[id]
    const state = snapshot.nodes.get(nodeInstance(id, row))
    if (!node || (options.mode !== 'design' && !state?.visible)) return []
    if (options.mode !== 'design' && !options.revealHidden && node.kind === 'field' && options.registry.designOnly(node)) return []
    const input = { ...scope, node, state: state ?? designState }
    const mediaId = options.loadMedia && authoredMediaId(node)
    const body = mediaId && options.loadMedia ? <FormMediaView key={mediaId} id={mediaId} load={options.loadMedia}
      edit={options.mode === 'design'} t={options.t}>{blob => <NodeView {...input} media={{ id: mediaId, blob }} />}</FormMediaView>
      : <NodeView {...input} />
    let content: ReactNode = body
    if (options.mode === 'design') {
      const frame = (moveHandle?: ReactNode) =>
        <DesignNodeFrame node={node} visible={state?.visible ?? true} options={options} moveHandle={moveHandle}>{body}</DesignNodeFrame>
      content = options.design?.renderFrame ? options.design.renderFrame(node, frame) : frame()
    }
    const layout = options.mode === 'design' ? options.design?.layoutFor?.(node) : undefined
    return [{ id, layout: layout ?? node.layout, content }]
  })
  return <Grid items={items} />
}, sameRowFields)

function NodeView({ node, state, media, ...scope }: Scope & {
  readonly node: Node
  readonly state: NodeState
  readonly media?: { readonly id: string; readonly blob: Blob }
}) {
  const { options, row, snapshot } = scope
  const { dataSource, engine, locale, mode, registry, t, uploads } = options
  const text = (value: Text | undefined) => value && engine.interpolate(value, row)
  const title = text(node.label)
  const description = text(node.description)

  if (node.kind === 'section') {
    const appearance = sectionPropsSchema.safeParse({ collapsible: node.props.collapsible, border: node.props.border }).data
    const collapsible = mode === 'fill' && appearance?.collapsible === true
    return <SectionView title={title || (collapsible ? t('form.section') : undefined)} description={description}
      bordered={appearance?.border ?? true} disabled={mode !== 'design' && !state.enabled}
      collapsible={collapsible} invalid={collapsible && sectionHasIssues(node.children, scope)}>
      {mode === 'design' && !node.children.length && <p className={styles.emptySection}>{t('form.emptySection')}</p>}
      <NodeList {...scope} ids={node.children} />
      {mode === 'design' && options.design?.renderContainerEnd?.(node)}
    </SectionView>
  }
  if (node.kind === 'repeat') {
    const parent = [...row, node.key]
    const count = mode === 'design'
      ? 1
      : Array.isArray(state.value) ? state.value.length : activeRows(snapshot, parent, node.children[0])
    return <RepeatView node={node} state={state} options={options} parent={parent} count={count} title={title} description={description}
      renderNodes={(path, ids) => <NodeList {...scope} ids={ids} row={path} />} />
  }
  if (node.kind === 'display') {
    const display = registry.resolveDisplay(node)
    if (display) return <div inert={mode === 'design'}>{display.render({
      node, mode, locale, defaultLocale: options.schema.settings.defaultLocale, t,
      interpolate: value => engine.interpolate(value, row),
      localAsset: fileId => media?.id === fileId ? media.blob : options.uploads.localPreview?.(fileId),
    })}</div>
  }
  const field = node.kind === 'field' ? registry.resolve(node) : undefined
  if (node.kind !== 'field' || !field) {
    return <div className={styles.unavailable}>
      {title && <strong>{title}</strong>}
      <p>{t('form.unsupportedField', { type: node.type })}</p>
    </div>
  }
  const writable = mode === 'fill' && state.enabled && !state.readonly
  const path = [...row, node.key]
  const scopedUploads = options.uploadsForField?.(path) ?? uploads
  const availableUploads = media ? { ...scopedUploads,
    localPreview: (id: string) => id === media.id ? media.blob : scopedUploads.localPreview?.(id),
  } : scopedUploads
  const issues = mode === 'fill' && options.submissionIssues
    ? [...state.issues, ...options.submissionIssues.filter(issue =>
      issue.path.length >= path.length && path.every((part, index) => issue.path[index] === part))]
    : state.issues
  const messages = issues.map(issue => typeof issue.message === 'string'
    ? t(issue.message, issue.params) : engine.interpolate(issue.message, row))
  const errors = options.submissionIssues && messages.length > 1 ? [...new Set(messages)] : messages
  const label = title || text(field.label) || node.key
  const help = text(node.help)
  const placeholder = text(node.placeholder)
  const observe = writable && !node.sensitive && !node.analytics?.exclude ? options.observeFieldFocus : undefined
  return <div className={styles.fieldBody} inert={mode === 'design'} {...(observe && {
    onFocus(event) {
      if (!(event.relatedTarget instanceof globalThis.Node) || !event.currentTarget.contains(event.relatedTarget)) {
        observe({ node, pageId: scope.pageId, element: event.currentTarget, focused: true, hadError: false })
      }
    },
    onBlur(event) {
      if (!(event.relatedTarget instanceof globalThis.Node) || !event.currentTarget.contains(event.relatedTarget)) {
        const validation = engine.getState().nodes.get(nodeInstance(node.id, row))
        observe({ node, pageId: scope.pageId, element: event.currentTarget, focused: false,
          hadError: Boolean(validation?.issues.length || options.submissionIssues?.some(issue =>
            issue.path.length >= path.length && path.every((part, index) => issue.path[index] === part))) })
      }
    },
  })}>
    <FieldShell label={label} {...(description && { description })} {...(help && { help })} errors={errors} required={state.required}>
      {({ ids, ...control }) => <>
        {field.render({
          node, state, value: state.value, mode, locale, defaultLocale: options.schema.settings.defaultLocale, t, ids, control, uploads: availableUploads, ...(placeholder && { placeholder }),
          ...(options.loadMedia && { loadMedia: options.loadMedia }),
          ...(writable && options.map && { map: options.map }),
          ...(writable && options.searchDatasetOptions && { searchDatasetOptions: (query: string) => options.searchDatasetOptions?.(path, query) }),
          dataSource: (id, params) => dataSource(id, params, path),
          onChange(value) { if (writable) engine.setValue(path, value) },
          onBlur() { if (writable) engine.validate({ path }) },
        })}
        {mode === 'fill' && state.enabled && options.renderFieldEnd?.({ node, value: state.value, path, inputId: ids.input })}
      </>}
    </FieldShell>
  </div>
}

function sectionHasIssues(ids: readonly NodeId[], scope: Scope): boolean {
  return ids.some(id => {
    const node = scope.options.schema.nodes[id]
    const state = scope.snapshot.nodes.get(nodeInstance(id, scope.row))
    if (!node || !state?.visible || !state.enabled) return false
    if (state.issues.length) return true
    if (node.kind === 'field' && scope.options.submissionIssues?.some(issue => {
      const path = [...scope.row, node.key]
      return issue.path.length >= path.length && path.every((part, index) => issue.path[index] === part)
    })) return true
    if (node.kind === 'section') return sectionHasIssues(node.children, scope)
    if (node.kind === 'repeat' && Array.isArray(state.value)) {
      return state.value.some((_, index) => sectionHasIssues(node.children, { ...scope, row: [...scope.row, node.key, index] }))
    }
    return false
  })
}

function activeRows(snapshot: FormState, root: ValuePath, firstChild?: NodeId) {
  let count = 0
  if (firstChild) {
    while (snapshot.nodes.has(nodeInstance(firstChild, [...root, count]))) count++
  }
  return count
}
