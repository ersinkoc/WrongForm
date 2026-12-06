import { emptySchema, HookPipeline } from '@wrongform/kernel'
import type { PrintModel } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { finalizeDocumentBytes, prepareDocumentModel } from './render-hooks.js'

const schema = emptySchema('tr')
const model: PrintModel = {
  tenant: { name: 'Demo' }, form: { title: 'Request', locale: 'tr', version: 1 },
  submission: { id: 'sub_A', status: 'new', statusLabel: 'Yeni', createdAt: '2026-03-16T08:30:12Z', number: 1 },
  schema, values: { answer: 'Stored' },
  state: { cells: new Map(), nodes: new Map(), pages: new Map(), values: {}, remote: [], vars: {}, diagnostics: [] },
  options: { showEmpty: false, paper: 'A4', orientation: 'portrait', marginsMm: schema.print.marginsMm },
}
const owner = { id: 'fixture-print', trust: 'core' } as const
const scope = { tenantId: 'tnt_fixture', requestId: 'doc_fixture' }
const template = { id: 'dt_fixture', version: 1 }

test('rejects invalid hook options before rendering', async () => {
  const hooks = new HookPipeline(() => new Set([owner.id]), { warn() {}, error() {} })
  hooks.on(owner, 'document.beforeRender', ({ model }) => ({ model: { options: {
    ...model.options, marginsMm: { ...model.options.marginsMm, top: 501 },
  } } }))
  await expect(prepareDocumentModel(hooks, model, template, scope)).rejects.toMatchObject({ code: 'hook.invalid_result' })
})

test('preserves a document veto without selecting another render path', async () => {
  const hooks = new HookPipeline(() => new Set([owner.id]), { warn() {}, error() {} })
  hooks.on(owner, 'document.beforeRender', (_input, context) => context.veto('fixture.blocked', 'Blocked by fixture'))
  await expect(prepareDocumentModel(hooks, model, template, scope)).rejects.toMatchObject({ code: 'fixture.blocked' })
})

test('lets hooks read archived output and requires their returned bytes to match', async () => {
  const hooks = new HookPipeline(() => new Set([owner.id]), { warn() {}, error() {} })
  const document = { id: 'doc_fixture', submissionId: 'sub_fixture', templateId: template.id, templateVersion: 1, fileId: 'fil_fixture' }
  const bytes = new TextEncoder().encode('%PDF-1.7')
  hooks.on(owner, 'document.afterRender', ({ bytes }) => ({ bytes: bytes.slice() }))
  await expect(finalizeDocumentBytes(hooks, bytes, document, scope, true)).resolves.toEqual(bytes)

  const modified = new TextEncoder().encode('%PDF-1.7 changed')
  hooks.on(owner, 'document.afterRender', () => ({ bytes: modified }))
  await expect(finalizeDocumentBytes(hooks, bytes, document, scope, true)).rejects.toMatchObject({ code: 'hook.invalid_result' })
  await expect(finalizeDocumentBytes(hooks, bytes, document, scope)).resolves.toEqual(modified)
})
