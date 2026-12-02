import { v } from '@oxog/vld'
import { runtimeConfigSchema } from '@wrongform/kernel'
import { emptySchema, newId, nodeSchema, resolveText, valueSchema } from '@wrongform/schema'
import type { FormValues, Node, Text } from '@wrongform/schema'
import type { EventData, PrintModel } from '@wrongform/plugin-sdk'
import { JSDOM } from 'jsdom'
import React from 'react'
import type { ComponentType } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { ConformanceIssue } from './check.js'
import type { RecordedContribution } from './fake-context.js'
import type { FixtureOptions } from './fixtures.js'
import { asRecord, schemaSample } from './samples.js'

const modes = ['fill', 'design', 'readonly'] as const
const expressionValue = v.json<EventData>()
const domKeys = [
  'window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLFormElement', 'Element', 'Node', 'Event',
  'CustomEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame',
  'IS_REACT_ACT_ENVIRONMENT',
] as const

export function isFieldRenderer(record: RecordedContribution): boolean {
  return record.registry === 'fields' && (
    record.method === 'registerRenderer' || record.method === 'registerDisplayRenderer' ||
    record.method === 'registerInspector' || record.method === 'registerPrinter'
  )
}

function mount(component: unknown, props: Readonly<Record<string, unknown>>): void {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'https://example.test' })
  const originals = new Map(domKeys.map(key => [key, Reflect.getOwnPropertyDescriptor(globalThis, key)]))
  try {
    for (const key of domKeys) {
      let value: unknown = Reflect.get(dom.window, key)
      if (key === 'window') value = dom.window
      if (key === 'IS_REACT_ACT_ENVIRONMENT') value = true
      const binding = typeof value === 'function' && ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(key)
        ? value.bind(dom.window) : value
      Reflect.defineProperty(globalThis, key, { value: binding, configurable: true, writable: true })
    }
    const container = dom.window.document.createElement('div')
    dom.window.document.body.append(container)
    let failed = false
    const report = () => { failed = true }
    const root = createRoot(container, { onCaughtError: report, onUncaughtError: report, onRecoverableError: report })
    // Keep React work in this synchronous DOM scope. Production React has no act helper.
    const run = typeof React.act === 'function' ? React.act : flushSync
    try {
      // React validates the recorded component, including memo and forward-ref objects.
      void run(() => root.render(React.createElement(component as ComponentType<typeof props>, props)))
    } finally {
      void run(() => root.unmount())
    }
    if (failed) throw new Error('Component failed to render')
  } finally {
    for (const [key, original] of originals) {
      if (original === undefined) Reflect.deleteProperty(globalThis, key)
      else Reflect.defineProperty(globalThis, key, original)
    }
    dom.window.close()
  }
}

function fieldFixture(
  pluginId: string,
  name: string,
  lookup: Readonly<Record<string, unknown>>,
  options: FixtureOptions,
) {
  const propsSchema = runtimeConfigSchema.parse(lookup.propsSchema)
  const props = propsSchema.parse(lookup.defaultProps)
  const createValueSchema = lookup.valueSchema
  let value: unknown = null
  if (typeof createValueSchema === 'function') {
    const schema = runtimeConfigSchema.parse(createValueSchema(props))
    const supplied = options.fieldValues?.[name]
    const sample = supplied !== undefined && supplied.length ? schema.safeParse(supplied[0]) : undefined
    value = sample?.success ? sample.data : schemaSample(schema)?.output ?? null
  }
  const node: Node = nodeSchema.parse({
    id: newId('nd'), kind: lookup.kind, type: `${pluginId}/${name}`, typeVersion: lookup.version,
    label: lookup.label, props: lookup.defaultProps, layout: { span: 12 },
    ...(lookup.kind === 'field' || lookup.kind === 'repeat' ? { key: 'sample' } : {}),
    ...(lookup.kind === 'section' || lookup.kind === 'repeat' ? { children: [] } : {}),
  })
  const result = valueSchema.safeParse(value)
  const expression = expressionValue.safeParse(value)
  const state = { visible: true, enabled: true, readonly: false, required: false, value: expression.success ? expression.data : null, issues: [] }
  const base = emptySchema('en')
  const schema = { ...base, nodes: { [node.id]: node }, pages: base.pages.map(page => ({ ...page, children: [node.id] })) }
  const values: FormValues = result.success ? { sample: result.data } : {}
  const model: PrintModel = {
    tenant: { name: 'Fixture' }, form: { title: 'Fixture form', version: 1, locale: 'en' },
    submission: { id: 'sub_fixture', number: 1, createdAt: '2026-01-01T00:00:00Z', status: 'new', statusLabel: 'New' },
    schema, values, state: {
      values: expression.success ? { sample: expression.data } : {}, cells: new Map(), nodes: new Map([[node.id, state]]),
      pages: new Map(), vars: {}, remote: [], diagnostics: [],
    },
    options: schema.print,
  }
  return {
    node, props, value,
    state, model, locale: 'en', defaultLocale: 'en', t: (key: string) => key,
    interpolate: (text: Text) => resolveText(text, 'en', 'en'),
    ids: { input: 'fixture-input', label: 'fixture-label', description: 'fixture-description', error: 'fixture-error' },
    onBlur() {}, onChange() {}, dataSource: async () => [],
    uploads: { async upload() { throw new Error('Renderer fixture cannot upload') } },
  }
}

export function checkRendering(pluginId: string, records: readonly RecordedContribution[], options: FixtureOptions): ConformanceIssue[] {
  const issues: ConformanceIssue[] = []
  for (const { environment, method, arguments: [localName, component] } of records.filter(isFieldRenderer)) {
    const name = typeof localName === 'string' ? localName : ''
    const definitions = records.filter(record => record.registry === 'fields' && record.method === 'register' &&
      asRecord(record.arguments[0])?.name === name)
    const definition = definitions.find(record => record.environment === environment) ?? definitions[0]
    const field = asRecord(definition?.arguments[0])
    if (!field || method === 'registerDisplayRenderer' && field.kind !== 'display') {
      issues.push({ code: 'component.definition_missing', message: 'Field component requires a registered field definition', environment, name })
      continue
    }
    for (const mode of method === 'registerRenderer' || method === 'registerDisplayRenderer' ? modes : [undefined]) {
      try {
        const props = fieldFixture(pluginId, name, field, options)
        mount(component, mode === undefined ? props : { ...props, mode, state: { ...props.state, readonly: mode === 'readonly' } })
      } catch {
        const message = mode === undefined ? 'Field component failed to mount' : `Field component failed to mount in ${mode} mode`
        issues.push({ code: 'component.render_failed', message, environment, name })
      }
    }
  }
  return issues
}
