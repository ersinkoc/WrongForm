import { v } from '@oxog/vld'
import { createRegistryCatalog, emptySchema, HookPipeline, RequestContextStore } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { respondentSubmissionSchema } from '../../api/schemas/respondent.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { createSubmissionValidation } from './submission-validation.js'

const fieldPlugin = 'fixture-fields'
const enabled = new Set([fieldPlugin])
const now = new Date('2026-07-26T14:00:10Z')
const nowAnchor = new Date('2026-07-26T14:00:00Z')

function fixture() {
  const request = new RequestContextStore()
  const registries = createRegistryCatalog(() => enabled)
  const hooks = new HookPipeline(() => new Set(['fixture-policy']), { warn() {}, error() {} })
  const field = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string',
    normalize: (value: unknown) => typeof value === 'string' ? value.trim() : value,
    valueSchema: () => v.string() }
  registries.fields.register(fieldPlugin, field)
  const schema = emptySchema('tr')
  const base = { type: 'fixture-fields/text', kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const form: StoredRespondent['form'] = {
    id: 'frm_fixture', versionId: 'fv_fixture', title: 'Talep', version: 1, pluginLock: { [fieldPlugin]: '1.0.0' },
    schema: {
      ...schema,
      pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03'] }],
      nodes: {
        nd_01: { ...base, id: 'nd_01', key: 'name', logic: { required: true } },
        nd_02: { ...base, id: 'nd_02', key: 'email' },
        nd_03: { ...base, id: 'nd_03', key: 'hidden', logic: { visible: 'false' } },
      },
      settings: { ...schema.settings, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 10 },
        verification: { email: { nodeKey: 'email', requiredBeforeSubmit: true } } },
    },
  }
  const respondent: StoredRespondent = {
    form, link: { id: 'lnk_fixture', tenantId: 'tnt_fixture', kind: 'public' },
    session: { id: 'rs_fixture', locale: 'tr', nowAnchor, expiresAt: new Date('2026-07-27T14:00:00Z'),
      initialValues: { email: 'verified@example.test' }, lockedKeys: ['email'], linkContext: { prefill: {}, url: {} } },
    verified: { email: 'verified@example.test' },
  }
  const withRequest = <Result>(callback: () => Result, clock = now) => request.run({
    tenantId: null, requestId: 'req_fixture', actor: null, locale: 'en', now: clock,
    permissions: { tenant: new Set(), workspaces: new Map() },
  }, callback)
  const guard = vi.fn((): 'allow' | 'reject' => 'allow')
  const validate = createSubmissionValidation({ registries, requests: request, hooks }, guard)
  return { request, hooks, respondent, guard, validate, withRequest }
}

const owner = { trust: 'core', id: 'fixture-policy' } as const
const input = { values: { name: '  Ada  ', email: 'forged@example.test', hidden: 'discard' }, visitedPages: [], clientDurationMs: 1 }
const signal = new AbortController().signal

test('uses server elapsed time and stops silent spam before running hooks or contributions', async () => {
  const { hooks, guard, validate, respondent, withRequest } = fixture()
  const handler = vi.fn()
  hooks.on(owner, 'submission.beforeValidate', handler)
  guard.mockReturnValueOnce('reject')
  await expect(withRequest(() => validate({ ...input, honeypot: 'filled', clientDurationMs: 800_000 }, respondent, 'Europe/Istanbul',
    enabled, signal))).resolves.toEqual({ kind: 'discarded' })
  expect(guard).toHaveBeenCalledExactlyOnceWith({ honeypotEnabled: true, honeypotValue: 'filled', minFillSeconds: 10, elapsedMs: 10_000 })
  expect(handler).not.toHaveBeenCalled()
})

test('normalizes and filters recorded values before calling the validation hook in the respondent scope', async () => {
  const { request, hooks, guard, validate, respondent, withRequest } = fixture()
  const after = vi.fn(() => {
    expect(request.require()).toMatchObject({ tenantId: respondent.link.tenantId, actor: { kind: 'respondent', id: respondent.session.id } })
  })
  hooks.on(owner, 'submission.beforeValidate', request => ({ values: { ...request.values, name: '  Alan  ' } }))
  hooks.on(owner, 'submission.validate', after)
  const result = await withRequest(() => validate(input, respondent, 'Europe/Istanbul', enabled, signal))
  expect(result).toMatchObject({ kind: 'validated', values: { name: 'Alan', email: 'verified@example.test' }, elapsedMs: 10_000 })
  expect(after).toHaveBeenCalledWith(expect.objectContaining({ values: { name: 'Alan', email: 'verified@example.test' } }), expect.anything())
  expect(guard).toHaveBeenCalledWith(expect.objectContaining({ elapsedMs: 10_000 }))
})

test('requires a stored communication proof and returns field-specific engine and hook errors', async () => {
  const { hooks, validate, respondent, withRequest } = fixture()
  const missingVerification = { ...respondent, verified: {} }
  await expect(withRequest(() => validate(input, missingVerification, 'UTC', enabled, signal)))
    .rejects.toMatchObject({ code: 'validation.failed', details: { issues: [{ code: 'respondent.verify_email', path: ['email'] }] } })
  await expect(withRequest(() => validate({ ...input, values: { name: ' ' } }, respondent, 'UTC', enabled, signal)))
    .rejects.toMatchObject({ code: 'validation.failed', details: { issues: [{ code: 'core.required', path: ['name'] }] } })
  hooks.on(owner, 'submission.validate', () => ({ issues: [
    { code: 'fixture.policy', path: ['name'], message: 'Bu ad kullanılamıyor' },
    { code: 'fixture.notice', path: [], severity: 'warning' },
  ] }))
  await expect(withRequest(() => validate(input, respondent, 'UTC', enabled, signal)))
    .rejects.toMatchObject({ code: 'validation.failed', details: { issues: [{ code: 'fixture.policy', path: ['name'], message: 'Bu ad kullanılamıyor' }] } })
})


test('bounds hook-generated values and accepts only the documented submission request members', async () => {
  expect(respondentSubmissionSchema.safeParse(input).success).toBe(true)
  expect(respondentSubmissionSchema.safeParse({ ...input, clientDurationMs: -1 }).success).toBe(false)
  expect(respondentSubmissionSchema.safeParse({ ...input, remoteResults: [] }).success).toBe(false)

  const { hooks, validate, respondent, withRequest } = fixture()
  hooks.on(owner, 'submission.beforeValidate', () => ({ values: { name: 'x'.repeat(1_048_576) } }))
  await expect(withRequest(() => validate(input, respondent, 'UTC', enabled, signal)))
    .rejects.toMatchObject({ code: 'hook.invalid_result' })
})
