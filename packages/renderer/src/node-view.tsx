import type { FormState, NodeState, ValuePath } from '@wrongform/engine'
import type { Node, NodeId, Text } from '@wrongform/schema'
import { repeatPropsSchema } from '@wrongform/schema'
import { FieldShell } from './field-shell.js'
import type { FormViewProps } from './form-view.js'
import { Grid } from './grid.js'
import styles from './renderer.module.css'

const designState: NodeState = { visible: true, enabled: false, required: false, readonly: true, value: null, issues: [] }

interface Scope {
  readonly options: FormViewProps
  readonly snapshot: FormState
  readonly row: ValuePath
}

function nodeInstance(id: NodeId, row: ValuePath) {
  return row.length ? `${id}@${row.join('.')}` : id
}

export function NodeList({ ids, ...scope }: Scope & { readonly ids: readonly NodeId[] }) {
  const { options, snapshot, row } = scope
  const items = ids.flatMap(id => {
    const node = options.schema.nodes[id]
    const state = snapshot.nodes.get(nodeInstance(id, row))
    if (!node || (options.mode !== 'design' && !state?.visible)) return []
    return [{ id, layout: node.layout, content: <NodeView {...scope} node={node} state={state ?? designState} /> }]
  })
  return <Grid items={items} />
}

function NodeView({ node, state, ...scope }: Scope & { readonly node: Node; readonly state: NodeState }) {
  const { options, row, snapshot } = scope
  const { dataSource, engine, locale, mode, registry, t, uploads } = options
  const text = (value: Text | undefined) => value && engine.interpolate(value, row)
  const title = text(node.label)
  const description = text(node.description)

  if (node.kind === 'section') {
    return <fieldset className={styles.group} disabled={!state.enabled}>
      {title && <legend>{title}</legend>}
      {description && <p>{description}</p>}
      <NodeList {...scope} ids={node.children} />
    </fieldset>
  }
  if (node.kind === 'repeat') {
    const props = repeatPropsSchema.safeParse(node.props).data
    const parent = [...row, node.key]
    const count = mode === 'design'
      ? 1
      : Array.isArray(state.value) ? state.value.length : activeRows(snapshot, parent, node.children[0])
    return <fieldset className={styles.group} disabled={!state.enabled}>
      {title && <legend>{title}</legend>}
      {description && <p>{description}</p>}
      {Array.from({ length: count }, (_, index) => {
        const childRow = [...parent, index]
        const label = props?.itemLabel ? engine.interpolate(props.itemLabel, childRow) : t('form.repeatItem', { number: index + 1 })
        return <fieldset className={styles.repeatItem} key={index}>
          <legend>{label}</legend>
          <NodeList {...scope} ids={node.children} row={childRow} />
        </fieldset>
      })}
    </fieldset>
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
  const errors = state.issues.map(issue => typeof issue.message === 'string'
    ? t(issue.message, issue.params) : engine.interpolate(issue.message, row))
  const label = title || text(field.label) || node.key
  const help = text(node.help)
  return <div inert={mode === 'design'}>
    <FieldShell label={label} {...(description && { description })} {...(help && { help })} errors={errors} required={state.required}>
      {({ ids, ...control }) => field.render({
        node, state, value: state.value, mode, locale, t, ids, control, uploads, dataSource,
        onChange(value) { if (writable) engine.setValue(path, value) },
        onBlur() { if (writable) engine.validate({ path }) },
      })}
    </FieldShell>
  </div>
}

function activeRows(snapshot: FormState, root: ValuePath, firstChild?: NodeId) {
  let count = 0
  if (firstChild) {
    while (snapshot.nodes.has(nodeInstance(firstChild, [...root, count]))) count++
  }
  return count
}
