import { v } from '@oxog/vld'
import { expect, expectTypeOf, test } from 'vitest'
import { defineServer } from './index.js'
import { defineBuilder, definePrint, defineRuntime } from './client.js'
import type { PaymentIntent, PdfElementRenderModel } from './client.js'
import type { ServerContext } from './index.js'

test('covers the server registries in the SDK manifest catalog', () => {
  type NonRegistry = 'plugin' | 'log' | 'config' | 'secrets' | 'tenantSecretValidators' | 'kv' | 'events' | 'audit' | 'net' | 'webhookTransport' | 'db' | 'http' | 'passwords' | 'totp' | 'magicLinks' |
    'forms' | 'submissions' | 'files' | 'documents' | 'notify' | 'ai' | 'withTenant' | 'hooks' | 'services' | 'lifecycle'
  type ExtraRegistries = 'builderPanels' | 'builderLints' | 'httpRoutes'
  expectTypeOf<Exclude<keyof ServerContext, NonRegistry> | ExtraRegistries>()
    .toEqualTypeOf<import('./index.js').PluginContribution>()
})

test('infers configuration and input across later-phase server contributions', () => {
  const configSchema = v.strictObject({ enabled: v.boolean() })
  const setup = defineServer(ctx => {
    ctx.antivirus.register({
      name: 'scanner', configSchema,
      async scan(_stream, cfg) { return { clean: cfg.enabled } },
    })
    ctx.pdfRenderers.register({
      name: 'pdf', configSchema,
      async render(input, cfg) {
        expectTypeOf(input.paper).toEqualTypeOf<'A4' | 'A5' | 'Letter' | 'Legal'>()
        return new TextEncoder().encode(cfg.enabled ? input.html : '')
      },
    })
    ctx.aiTools.register({
      name: 'check', description: 'Returns a typed value', features: ['builder.chat'], inputSchema: v.string(),
      async run(input, scope) { return { name: input.toUpperCase(), feature: scope.feature } },
    })
    ctx.workflowSteps.register({
      name: 'gate', label: { en: 'Gate' }, icon: 'check', category: 'control',
      configSchema, defaultConfig: { enabled: true }, outcomes: ['done'],
      async enter(scope) {
        expectTypeOf(scope.config.enabled).toBeBoolean()
        return { complete: { outcome: 'done', data: { id: scope.submission.id } } }
      },
    })
    ctx.kmsProviders.register({
      name: 'kms', configSchema,
      async wrap(key, cfg) { return cfg.enabled ? key : new Uint8Array() },
      async unwrap(key) { return key },
    })
    ctx.dashboardWidgets.register({
      name: 'widget', label: { en: 'Widget' }, icon: 'chart', configSchema, defaultSize: { w: 2, h: 1 },
      async query(cfg, scope) { return cfg.enabled ? scope.formMetrics('form') : null },
    })
  })
  expect(setup).toBeTypeOf('function')
})

test('binds browser contributions by local name', () => {
  const runtime = defineRuntime(ctx => {
    ctx.paymentProviders.register({ name: 'payment', component: (props: { intent: PaymentIntent }) => props.intent.intentId })
  })
  const builder = defineBuilder(ctx => {
    ctx.adminPages.register({ id: 'settings', component: () => null })
    ctx.builderLints.register({ name: 'empty', run: schema => schema.pages.length ? [] : [{ code: 'empty', message: 'Empty form' }] })
    ctx.dashboardWidgets.register({ name: 'widget', component: ({ data }: { config: object; data: number }) => String(data) })
  })
  const print = definePrint(ctx => {
    ctx.pdfElements.registerRenderer('title', ({ model }: { props: object; model: PdfElementRenderModel }) => model.form.title)
  })
  expect(runtime).toBeTypeOf('function')
  expect(builder).toBeTypeOf('function')
  expect(print).toBeTypeOf('function')
})
