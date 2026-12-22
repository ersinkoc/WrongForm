import { v } from '@oxog/vld'
import { defineFieldType, definePlugin } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { checkPlugin } from './check.js'
import { runConformance } from './conformance.js'
import type { FixtureEntries } from './fixtures.js'

const plugin = definePlugin({
  id: 'test-plugin', version: '1.0.0', engine: '>=0.9.0 <2.0.0', trust: 'platform', author: 'Fixture', license: 'MIT',
  displayName: { en: 'Test' }, description: { en: 'Fixture' }, entries: { server: './server.ts' },
  contributes: ['fields', 'functions', 'validators', 'locales'],
})
const amount = defineFieldType({
  name: 'amount', version: 1, kind: 'field', category: 'basic', icon: 'number', label: { en: 'Amount' },
  propsSchema: v.strictObject({ min: v.number() }), defaultProps: { min: 2 },
  valueSchema: props => v.number().min(props.min), exprType: 'number', ai: { description: 'Numeric amount' },
})
runConformance(plugin, { entries: { server(ctx) { ctx.fields.register(amount) } } })

const fixtures: readonly { readonly code: string; readonly server: NonNullable<FixtureEntries['server']> }[] = [
  { code: 'purity.clock', server: ctx => ctx.functions.register({
    name: 'impure', signature: { params: [], returns: 'number' }, impl() { return Date.now() },
  }) },
  { code: 'plugin.permission_denied', server: ctx => ctx.http.route('GET', '/bad', () => new Response(), { auth: 'public' }) },
  { code: 'field.default_props', server(ctx) {
    // @ts-expect-error An untyped plugin can register malformed props.
    ctx.fields.register({ ...amount, defaultProps: { min: 'invalid' } })
  } },
  { code: 'field.ai_description', server: ctx => ctx.fields.register({ ...amount, ai: { description: ' ' } }) },
  { code: 'locale.missing_english', server: ctx => ctx.locales.registerMessages('tr', { text: 'Yalnız Türkçe' }) },
]

test.each(fixtures)('finds $code in a broken entry', async ({ code, server }) => {
  const issues = await checkPlugin(plugin, { entries: { server } })
  expect(issues.map(issue => issue.code)).toContain(code)
})

test('accepts a conforming plugin and validates supplied values and old props', async () => {
  const server: NonNullable<FixtureEntries['server']> = ctx => {
    ctx.fields.register({ ...amount, version: 2, migrateProps: () => ({ min: 2 }) })
    ctx.functions.register({
      name: 'pure', signature: { params: [{ type: 'string' }], returns: 'string' },
      impl([value]) { return typeof value === 'string' ? value.toUpperCase() : '' },
    })
    ctx.validators.register({
      name: 'nonnegative', paramsSchema: v.strictObject({ threshold: v.number().default(0) }), appliesTo: ['number'],
      messageKey: 'invalid', ai: { description: 'Nonnegative' },
      validate: (value, params) => typeof value === 'number' && value >= params.threshold ? null : { code: 'invalid', message: 'Invalid' },
    })
    ctx.locales.registerMessages('en', { invalid: 'Invalid' })
    ctx.locales.registerMessages('tr', { invalid: 'Geçersiz' })
  }
  const options = { entries: { server }, previousFieldProps: { amount: { 1: { oldMin: 2 } } } }
  expect(await checkPlugin(plugin, options)).toEqual([])
  expect(await checkPlugin(plugin, { ...options, fieldValues: { amount: [1] } })).toContainEqual(
    expect.objectContaining({ code: 'field.value_sample', name: 'amount' }),
  )
  expect(await checkPlugin(plugin, { entries: { server } })).toContainEqual(
    expect.objectContaining({ code: 'field.migration_sample', name: 'amount' }),
  )
})

test('checks workflow step schemas, defaults, outcomes and callbacks', async () => {
  const shape = { ...plugin, contributes: ['workflowSteps'] as const }
  const options = { entries: { server: ((ctx) => {
    ctx.workflowSteps.register({
      name: 'test-step', label: { en: 'Test' }, icon: 'check', category: 'automatic',
      configSchema: v.strictObject({ enabled: v.boolean() }),
      // @ts-expect-error An untyped plugin can register invalid defaults.
      defaultConfig: { enabled: 'yes' },
      outcomes: ['done', 'done'],
      async enter() { return { complete: { outcome: 'done' } } },
    })
  }) satisfies NonNullable<FixtureEntries['server']> } }
  expect(await checkPlugin(shape, options)).toMatchObject([
    { code: 'workflow.default_config', name: 'test-step' },
    { code: 'workflow.outcomes', name: 'test-step' },
  ])
})

test('records TOTP registration using a fixture without granting operational access', async () => {
  const core = { ...plugin, trust: 'core' as const, contributes: ['authProviders'] as const, permissions: ['identity:totp'] as const }
  const register: NonNullable<FixtureEntries['server']> = ctx => {
    const { totp } = ctx
    ctx.authProviders.register({
      name: 'totp', kind: 'mfa', totp: {
        setup: totp.setup.bind(totp), confirm: totp.confirm.bind(totp), verify: totp.verify.bind(totp),
      },
    })
  }
  expect(await checkPlugin(core, { entries: { server: register } })).toEqual([])
  expect(await checkPlugin(core, { entries: { server: register }, approvedPermissions: new Set() }))
    .toMatchObject([{ code: 'plugin.permission_denied' }])
  expect(await checkPlugin(core, { entries: { async server(ctx) {
    await ctx.totp.setup({ token: 'fixture', csrfToken: 'fixture' })
  } } })).toMatchObject([{ code: 'testing.fixture_invoked' }])
})
