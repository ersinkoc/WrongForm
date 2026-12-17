import { readFile } from 'node:fs/promises'
import type { PluginContribution, PluginEntry } from '@wrongform/plugin-sdk'

export const templateNames = ['field', 'country', 'locale', 'provider', 'workflow-step'] as const
export type TemplateName = (typeof templateNames)[number]

interface Template {
  readonly contributes: readonly PluginContribution[]
  readonly entries: Readonly<Partial<Record<PluginEntry, string>>>
  readonly sources: Readonly<Record<string, string>>
}

export async function pluginTemplate(name: TemplateName, id: string): Promise<Template> {
  switch (name) {
    case 'field': return {
      contributes: ['fields'],
      entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.tsx', print: './src/print.tsx' },
      sources: {
        'src/field.ts': `import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk'

const propsSchema = v.strictObject({ placeholder: v.string() })
export type Props = v.infer<typeof propsSchema>

export const field = defineFieldType({
  name: 'sample-text', version: 1, kind: 'field', category: 'basic', icon: 'text',
  label: { en: 'Sample text' }, propsSchema, defaultProps: { placeholder: '' },
  valueSchema: () => v.string(), exprType: 'string',
  ai: { description: 'A single-line text field' },
})
`,
        'src/server.ts': `import { defineServer } from '@wrongform/plugin-sdk'
import { field } from './field.js'

export default defineServer(ctx => ctx.fields.register(field))
`,
        'src/runtime.tsx': `import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { Props } from './field.js'

export default defineRuntime(ctx => ctx.fields.registerRenderer<Props, string>('sample-text', ({
  props, value, state, mode, ids, onChange, onBlur,
}) => (
  <input id={ids.input} aria-labelledby={ids.label} value={value ?? ''} placeholder={props.placeholder}
    disabled={!state.enabled} readOnly={state.readonly || mode !== 'fill'}
    onChange={event => onChange(event.currentTarget.value)} onBlur={onBlur} />
)))
`,
        'src/builder.tsx': `import { defineBuilder } from '@wrongform/plugin-sdk/client'
import type { Props } from './field.js'

export default defineBuilder(ctx => ctx.fields.registerInspector<{ readonly props: Props }>('sample-text', ({ props }) => (
  <span>{props.placeholder}</span>
)))
`,
        'src/print.tsx': `import { definePrint } from '@wrongform/plugin-sdk/client'

export default definePrint(ctx => ctx.fields.registerPrinter<{ readonly value: string | null }>('sample-text', ({ value }) => (
  <span>{value}</span>
)))
`,
      },
    }
    case 'country': return {
      contributes: ['locales'], entries: { server: './src/server.ts' },
      sources: {
        'src/server.ts': `import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => {
  ctx.locales.registerMessages('en', { ${JSON.stringify(`${id}.address.postal_code`)}: 'ZIP code' })
  ctx.locales.registerAddressFormat({
    country: 'US',
    fields: [
      { key: 'line1', label: { en: 'Street address' }, required: true },
      { key: 'city', label: { en: 'City' }, required: true },
      { key: 'region', label: { en: 'State' }, required: true },
      { key: 'postalCode', label: { en: 'ZIP code' }, required: true },
    ],
    printTemplate: '{line1}\\n{city}, {region} {postalCode}',
  })
})
`,
      },
    }
    case 'locale': {
      const location = new URL('../templates/locale/', import.meta.url)
      const files = ['field.ts', 'messages.ts', 'locales.ts', 'consent.ts', 'server.ts', 'runtime.tsx', 'builder.ts'] as const
      return {
        contributes: ['fields', 'locales', 'blocks'],
        entries: { server: './src/server.ts', runtime: './src/runtime.tsx', builder: './src/builder.ts' },
        sources: Object.fromEntries(await Promise.all(files.map(async file => [
          `src/${file}`, (await readFile(new URL(`${file}.txt`, location), 'utf8')).replaceAll('__PLUGIN_ID__', id),
        ]))),
      }
    }
    case 'provider': return {
      contributes: ['storage'], entries: { server: './src/server.ts' },
      sources: {
        'src/server.ts': `import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => ctx.storage.register({
  name: 'memory',
  configSchema: v.strictObject({}),
  create() {
    const files = new Map<string, Blob>()
    return {
      async put(key, body, { size, mime }) {
        const bytes = await new Response(body).arrayBuffer()
        if (bytes.byteLength !== size) throw new Error('Upload size does not match')
        files.set(key, new Blob([bytes], { type: mime }))
      },
      async get(key, range) {
        const file = files.get(key)
        if (!file) throw new Error('File not found')
        return (range ? file.slice(range.start, range.end + 1) : file).stream()
      },
      async head(key) {
        const file = files.get(key)
        return file ? { size: file.size } : null
      },
      async delete(key) { files.delete(key) },
    }
  },
}))
`,
      },
    }
    case 'workflow-step': return {
      contributes: ['workflowSteps'], entries: { server: './src/server.ts' },
      sources: {
        'src/server.ts': `import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'

export default defineServer(ctx => ctx.workflowSteps.register({
  name: 'complete', label: { en: 'Complete' }, icon: 'check', category: 'control',
  configSchema: v.strictObject({}), defaultConfig: {}, outcomes: ['done'],
  async enter() { return { complete: { outcome: 'done' } } },
}))
`,
      },
    }
  }
}
