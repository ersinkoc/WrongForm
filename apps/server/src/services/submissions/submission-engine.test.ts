import { v } from '@oxog/vld'
import type { FieldValidationContext, FormEngineInput } from '@wrongform/engine'
import { createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import type { StoredRespondent } from '../respondent/session-access.js'
import { createSubmissionEngine, pinnedSubmissionPlugins } from './submission-engine.js'

const nowAnchor = new Date('2026-12-01T22:30:00Z')
const fields = 'fixture-fields'
const functions = 'fixture-functions'

function respondent(schema: StoredRespondent['form']['schema']): StoredRespondent {
  return {
    form: { id: 'frm_fixture', versionId: 'fv_fixture', title: 'Request', version: 1, schema, pluginLock: { [fields]: '0.1.0', [functions]: '0.1.0' } },
    link: { id: 'lnk_fixture', tenantId: 'tnt_fixture', kind: 'public' },
    session: {
      id: 'rs_fixture', locale: 'en', nowAnchor, expiresAt: new Date('2026-12-02T22:30:00Z'), initialValues: { locked: 'authoritative' },
      lockedKeys: ['locked', 'absent'], linkContext: { prefill: {}, url: { campaign: 'trusted' } },
    },
    verified: {},
  }
}

type FieldNode = Extract<FormEngineInput['schema']['nodes'][`nd_${string}`], { kind: 'field' }>

function schemaFixture() {
  const base = emptySchema('en')
  function field(id: FieldNode['id'], key: string, logic: NonNullable<FieldNode['logic']> = {}): FieldNode {
    return { id, key, logic, kind: 'field', type: `${fields}/short-text`, typeVersion: 1, layout: { span: 12 }, props: {} }
  }
  const route: FieldNode = { ...field('nd_01', 'route'), validations: [{ id: `${fields}/scope` }] }
  const nodes = [
    route, field('nd_02', 'locked'), field('nd_03', 'absent'), field('nd_04', 'hidden', { visible: 'false' }),
    field('nd_05', 'disabled', { enabled: 'false' }), field('nd_06', 'unused', { required: true }),
    field('nd_07', 'derived', { value: 'fixture.decorate($link.url.campaign)' }),
  ]
  return respondent({
    ...base, nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
    pages: [
      { id: 'pg_01', children: nodes.slice(0, 5).map(node => node.id), next: [{ when: 'route == "done"', goto: 'pg_03' }] },
      { id: 'pg_02', children: ['nd_06'] }, { id: 'pg_03', children: ['nd_07'] },
    ],
    settings: { ...base.settings, mode: 'wizard', wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: true } },
  })
}

test('replays the published route with pinned normalizers, functions, and locked values', () => {
  const enabled = new Set([fields, functions])
  const registries = createRegistryCatalog(() => enabled)
  const verify = vi.fn((_value: unknown, _params: unknown, context: FieldValidationContext) => {
    return context.now === nowAnchor.toISOString() ? null : { code: 'fixture.time', message: 'Unexpected timestamp' }
  })
  const text = {
    name: 'short-text', kind: 'field', version: 1, exprType: 'string',
    propsSchema: v.strictObject({}), valueSchema: () => v.string().nullable(),
    normalize: (value: unknown) => typeof value === 'string' ? value.trim() : value,
  }
  const validator = { name: 'scope', paramsSchema: v.strictObject({}), validate: verify }
  const decorate = {
    name: 'decorate', callName: 'fixture.decorate', signature: { params: [{ type: 'string' }], returns: 'string' },
    impl: (args: readonly unknown[]) => 'trusted:' + String(args[0]),
  }
  registries.fields.register(fields, text)
  registries.validators.register(fields, validator)
  registries.functions.register(functions, decorate)
  const raw = { route: '  done  ', hidden: 'forged', disabled: 'forged', locked: 'forged',
    absent: 'forged', unused: 'forged', derived: 'forged', unexpected: 'forged' }
  const result = createSubmissionEngine(schemaFixture(), registries, enabled, 'UTC', raw).collectSubmission()
  expect(result.data).toEqual({ route: 'done', locked: 'authoritative', absent: null, derived: 'trusted:trusted' })
  expect(verify).toHaveBeenCalledWith('done', {}, expect.objectContaining({ path: ['route'], now: nowAnchor.toISOString() }))
  expect(() => createSubmissionEngine(schemaFixture(), registries, new Set([functions]), 'UTC', raw))
    .toThrow(expect.objectContaining({ code: 'plugin.unavailable' }))
})

test('requires the recorded version or a compatible built-in release, and the current candidate', async () => {
  const rows = [
    { id: fields, version: '0.1.0', candidate: 'fixture-a', dependsOn: [] },
    { id: functions, version: '0.1.0', candidate: null, dependsOn: [] },
    { id: 'unrelated', version: '0.9.0', candidate: null, dependsOn: [] },
  ]
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValue(rows)
  const isCurrentPlugin = vi.fn(() => true)
  const published = schemaFixture()
  expect(await pinnedSubmissionPlugins({ query }, published, { isCurrentPlugin })).toEqual(new Set([fields, functions]))
  expect(query).toHaveBeenCalledWith(expect.stringContaining('effective_tenant_plugins'), [published.link.tenantId])
  expect(isCurrentPlugin).toHaveBeenCalledWith(fields, 'fixture-a')
  isCurrentPlugin.mockReturnValueOnce(false)
  await expect(pinnedSubmissionPlugins({ query }, published, { isCurrentPlugin })).rejects.toMatchObject({ code: 'plugin.unavailable' })
  query.mockResolvedValueOnce([{ ...rows[0], version: '0.1.1' }, rows[1]!])
  await expect(pinnedSubmissionPlugins({ query }, published, { isCurrentPlugin })).rejects.toMatchObject({ code: 'plugin.unavailable' })

  const upgraded = [{ ...rows[0], version: '0.2.0' }, rows[1]!]
  const runsPublishedPlugin = vi.fn((id: string, version: string) => id === fields && version === '0.1.0')
  query.mockResolvedValue(upgraded)
  expect(await pinnedSubmissionPlugins({ query }, published, { isCurrentPlugin, runsPublishedPlugin })).toEqual(new Set([fields, functions]))
  expect(runsPublishedPlugin).toHaveBeenCalledExactlyOnceWith(fields, '0.1.0')
  isCurrentPlugin.mockReturnValueOnce(false)
  await expect(pinnedSubmissionPlugins({ query }, published, { isCurrentPlugin, runsPublishedPlugin })).rejects.toMatchObject({ code: 'plugin.unavailable' })
})
