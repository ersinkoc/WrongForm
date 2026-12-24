import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { v } from '@oxog/vld'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { draftPrintPreviewResult } from '@wrongform/builder-core/query'
import {
  aiTemplateProposal, createIdentitySessions, createOllamaTransport, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations,
} from '@wrongform/kernel'
import type { AiChatRequest, AiChunk } from '@wrongform/kernel'
import { createBuilderAiRoutes, createDocumentDraftPreviewRoute, createHttpApp, createTenantAi, createTenantAuthenticator } from '@wrongform/server'
import { renderPdfVisual } from '@wrongform/testing/pdf-visual'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { pdfTemplateCases } from './template-eval-cases.js'
import { withTestDatabase } from './test-database.js'

const masterKey = Buffer.alloc(32, 128)
const origin = 'https://template-eval.example.test'
const plugins = [
  { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' },
  { id: 'pdf-designer', package: '@wrongform/plugin-pdf-designer', version: '0.1.0', trust: 'core' },
  { id: 'pdf-chromium', package: '@wrongform/plugin-pdf-chromium', version: '0.1.0', trust: 'core' },
] as const
const ollama = { id: 'ai-ollama', package: '@wrongform/plugin-ai-ollama', version: '0.1.0', trust: 'core' } as const
const model = process.env.WRONGFORM_AI_EVAL_REFERENCE_MODEL
const enabled = process.env.WRONGFORM_DATABASE_TESTS === '1' && process.env.WRONGFORM_AI_EVAL_PDF_TEMPLATE === '1'

interface Outcome {
  readonly id: string
  readonly proposal: number
  readonly preview: number | null
  readonly pages: number
  readonly visibleText: boolean
  readonly problem?: string
}

const problem = v.object({ code: v.string() })
const models = v.object({ models: v.array(v.object({ model: v.string(), digest: v.string().regex(/^[a-f0-9]{64}$/u) })) })
async function modelDigest(transport: ReturnType<typeof createOllamaTransport>, selected: string) {
  const response = await transport.listModels(AbortSignal.timeout(10_000))
  if (!response.ok) throw new Error('The local reference model catalog could not be read')
  const match = models.parse(await response.json()).models.find(entry => entry.model === selected)
  if (!match) throw new Error('Install the selected reference model in the local Ollama instance first')
  return match.digest
}

function exampleSchema(): FormSchema {
  const shape = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const fields: Node[] = [
    { ...shape, id: newId('nd'), key: 'applicant', label: { en: 'Applicant' } },
    { ...shape, id: newId('nd'), key: 'department', label: { en: 'Department' } },
  ]
  const base = emptySchema('en')
  return { ...base, nodes: Object.fromEntries(fields.map(node => [node.id, node])),
    pages: [{ id: newId('pg'), children: fields.map(node => node.id) }] }
}

test.runIf(enabled)('generates ten PDF proposals and prints each through the enabled Chromium renderer', async () => {
  if (model && process.env.WRONGFORM_OLLAMA_CLOUD_DISABLED !== 'true') throw new Error('The reference instance must have its cloud features disabled')
  const transport = model ? createOllamaTransport({ origin: 'http://127.0.0.1:11434', address: '127.0.0.1', cloudDisabled: true }) : undefined
  const digest = transport && model ? await modelDigest(transport, model) : undefined
  const installed = transport ? [...plugins, ollama] : plugins
  const output = resolve(process.env.WRONGFORM_AI_EVAL_TEMPLATE_ARTIFACTS ?? 'test-results/ai-evals/template-pdf')
  const report = resolve(process.env.WRONGFORM_AI_EVAL_REPORT ?? output + '.json')
  const outcomes: Outcome[] = []
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, roleId, formId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET permissions = ARRAY['ai:use','forms:read','documents:manage'] WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    await pool.query("UPDATE core.plans SET limits = '{\"aiTokensPerMonth\":1000000}' WHERE id = 'realtime-test'")
    await pool.query('UPDATE core.forms SET draft_schema = $3::jsonb WHERE tenant_id = $1 AND id = $2', [tenantId, formId, exampleSchema()])
    if (model) await pool.query('UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1', [tenantId, { ai: { provider: 'ai-ollama/chat', model } }])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-template-eval-'))
    try {
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      await Promise.all(installed.map(entry => symlink(fileURLToPath(new URL(`../../../plugins/${entry.id}/`, import.meta.url)),
        join(directory, 'node_modules', entry.package), 'junction')))
      const locked = Object.fromEntries(installed.map(({ id, ...entry }) => [id, { ...entry, permissions: [] }]))
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: locked }))
      const pluginIds = new Set<string>(installed.map(entry => entry.id))
      let current = pdfTemplateCases[0] ?? expect.unreachable()
      let rendered: Awaited<ReturnType<typeof renderPdfVisual>> | undefined
      function hasVisibleText() {
        return rendered?.textPages.some(page => page.trim().length > 0) === true
      }
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: installed,
        enabledPluginIds: owner => owner === tenantId ? pluginIds : new Set(), corePackages: new Map(installed.map(entry => [entry.id, entry.package])),
        ...(transport && { ollamaTransport: transport }), hookLogger: { warn() {}, error() {} },
        pdfRendererTransport: {
          async render(input, signal) {
            signal?.throwIfAborted()
            const artifact = pathToFileURL(join(output, current.id, 'layout.pdf'))
            rendered = await renderPdfVisual(input, { artifact, references: [] })
            signal?.throwIfAborted()
            return readFile(artifact)
          },
          async rasterize(_pdf, options, signal) {
            signal?.throwIfAborted()
            return (rendered?.pages ?? [])
              .filter(page => !options.pages || options.pages.includes(page.page))
              .map(page => ({ page: page.page, widthPt: page.widthPt, heightPt: page.heightPt, png: Buffer.from(page.png, 'base64') }))
          },
        },
      })
      try {
        for (const id of pluginIds) await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, id])
        const sessions = createIdentitySessions(database, { masterKey })
        const resolvePermissions = kernel.authorization?.resolvePermissions ?? expect.unreachable()
        const gateway = transport ? createTenantAi({ database, kernel, rateLimiter: createRateLimiter(database, { secret: masterKey }) }) : {
          async *chat(_scope: object, request: AiChatRequest): AsyncIterable<AiChunk> {
            expect(request.feature).toBe('template.generate')
            yield { type: 'text', delta: JSON.stringify(current.outline) }
            yield { type: 'done' }
          },
        }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, publicUrl: origin,
            authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createBuilderAiRoutes(kernel, gateway), createDocumentDraftPreviewRoute(kernel)],
        })
        const post = (path: string, input: object) => app.fetch(new Request(origin + '/api/v1/forms/' + formId + path, {
          method: 'POST', headers: { Cookie: cookie, Origin: origin, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }))
        for (const item of pdfTemplateCases) {
          current = item
          rendered = undefined
          const proposed = await post('/ai/template', { rev: 0, locale: 'en', instruction: item.instruction })
          const proposal: unknown = await proposed.json()
          if (!proposed.ok) {
            const code = problem.safeParse(proposal).data?.code
            outcomes.push({ id: item.id, proposal: proposed.status, preview: null, pages: 0, visibleText: false, ...(code && { problem: code }) })
          } else {
            const { definition, rev } = aiTemplateProposal.parse(proposal)
            const itemDirectory = join(output, item.id)
            await mkdir(itemDirectory, { recursive: true })
            await writeFile(join(itemDirectory, 'definition.json'), JSON.stringify(definition, null, 2) + '\n')
            const previewed = await post('/draft/print-preview', { rev, definition, locale: 'en',
              sampleValues: { applicant: 'Example Applicant', department: 'Intake' } })
            const data: unknown = await previewed.json()
            const pages = previewed.ok ? draftPrintPreviewResult.parse(data).pages.length : 0
            const code = previewed.ok ? undefined : problem.safeParse(data).data?.code
            outcomes.push({ id: item.id, proposal: proposed.status, preview: previewed.status, pages, visibleText: hasVisibleText(),
              ...(code && { problem: code }) })
          }
          if (model) process.stdout.write(`PDF proposal ${outcomes.length}/10: ${outcomes.at(-1)?.preview ?? outcomes.at(-1)?.proposal}\n`)
        }
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  if (transport && model && await modelDigest(transport, model) !== digest) throw new Error('The reference model changed during evaluation')
  const passed = outcomes.filter(outcome => outcome.proposal === 200 && outcome.preview === 200 && outcome.pages > 0 && outcome.visibleText).length
  await mkdir(dirname(report), { recursive: true })
  await writeFile(report, JSON.stringify({
    feature: 'template.generate', mode: model ? 'reference' : 'recorded', model: model ? 'ollama:' + model : 'recorded',
    ...(digest && { digest }), passed, attempts: outcomes.length, outcomes,
  }, null, 2) + '\n')
  expect(outcomes).toHaveLength(10)
  if (!process.env.WRONGFORM_AI_EVAL_REPORT) expect(outcomes.filter(item => item.pages === 0 || !item.visibleText)).toEqual([])
}, model ? 3_600_000 : 180_000)
