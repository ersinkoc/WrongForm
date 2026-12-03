import { v } from '@oxog/vld'
import { standardFunctions } from '@wrongform/engine'
import { choicePropsSchema, createRegistryCatalog, emptySchema } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import type { StoredRespondent } from '../respondent/session-access.js'
import { resolveSubmissionConfirmation } from './submission-confirmation.js'

const publicUrl = new URL('http://127.0.0.1:4187')
const fieldPlugin = 'fixture-fields'
const enabled = new Set([fieldPlugin])
const createdAt = '2026-07-26T14:00:10Z'
const saved = { number: 12, status: 'new', tags: ['review'], createdAt }
const message = { kind: 'message', title: { tr: 'Yanıt {{ $submission.number }}' }, body: { tr: 'Teşekkürler {{ name }}' },
  showEditLink: true, showPdfDownload: false } as const

function fixture(confirmation: StoredRespondent['form']['schema']['submit']) {
  const registries = createRegistryCatalog(() => enabled)
  const text = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), exprType: 'string',
    valueSchema: () => v.string() }
  registries.fields.register(fieldPlugin, text)
  for (const definition of standardFunctions.filter(entry => entry.name === 'concat' || entry.name === 'label')) {
    const callable = { ...definition, callName: definition.name }
    registries.functions.register(fieldPlugin, callable)
  }
  const base = emptySchema('tr')
  const field = { kind: 'field', type: 'fixture-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const respondent: StoredRespondent = {
    form: { id: 'frm_fixture', versionId: 'fv_fixture', title: 'Talep', version: 1, pluginLock: { [fieldPlugin]: '1.0.0' },
      schema: { ...base, submit: confirmation, pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }], nodes: {
        nd_01: { ...field, id: 'nd_01', key: 'name' },
        nd_02: { ...field, id: 'nd_02', key: 'hidden', logic: { visible: 'false' } },
      } } },
    link: { id: 'lnk_fixture', tenantId: 'tnt_fixture', kind: 'public' },
    session: { id: 'rs_fixture', locale: 'tr', nowAnchor: new Date(createdAt), expiresAt: new Date(createdAt),
      initialValues: { hidden: 'draft only' }, lockedKeys: ['hidden'], linkContext: { prefill: {}, url: {} } },
    verified: {},
  }
  return { registries, respondent, enabled, timezone: 'UTC', publicUrl, saved, values: { name: 'Ada' },
    restoreContributions: () => {} }
}

test('resolves the first matching on-publish rule with the stored number, tag, and canonical answer', () => {
  const result = resolveSubmissionConfirmation(fixture({ confirmation: message, rules: [
    { when: 'hidden == "draft only"', confirmation: { ...message, title: { tr: 'Incorrect branch' } } },
    { when: '$submission.status == "new" && name == "Ada"', confirmation: { ...message, body: { tr: '{{ $submission.tags[0] }} {{ name }}' } } },
    { when: 'true', confirmation: { ...message, title: { tr: 'Later branch' } } },
  ] }))
  expect(result).toEqual({ kind: 'message', title: 'Yanıt 12', body: 'review Ada', showEditLink: true, showPdfDownload: false })
})

test.each([
  ['"/thanks"', 'http://127.0.0.1:4187/thanks'],
  ['"http://example.test/thanks"', 'http://example.test/thanks'],
  ['concat("https://example.test/receipt/", $submission.number)', 'https://example.test/receipt/12'],
] as const)('accepts a safe published redirect %s', (url, expected) => {
  expect(resolveSubmissionConfirmation(fixture({ confirmation: { kind: 'redirect', url } })))
    .toEqual({ kind: 'redirect', url: expected })
})

test.each(['javascript:alert(1)', '//elsewhere.test/thanks', '/\\elsewhere.test/thanks', 'https://user@elsewhere.test/thanks'])(
  'uses the published message when a matching redirect is unsafe', url => {
    expect(resolveSubmissionConfirmation(fixture({ confirmation: message,
      rules: [{ when: 'true', confirmation: { kind: 'redirect', url: JSON.stringify(url) } }],
    }))).toMatchObject({ kind: 'message', title: 'Yanıt 12', body: 'Teşekkürler Ada' })
  },
)

test('uses options from validation only while their resolved input still matches', () => {
  const available = fixture({ confirmation: { ...message, body: { tr: 'Yer {{ label(name) }}' } } })
  const select = { name: 'select', version: 1, kind: 'field', exprType: 'string',
    propsSchema: choicePropsSchema, valueSchema: () => v.string() }
  available.registries.fields.register(fieldPlugin, select)
  const { form } = available.respondent
  const name = form.schema.nodes.nd_01
  if (name?.kind !== 'field') return expect.unreachable('Expected the name field')
  form.schema.nodes.nd_01 = { ...name, type: 'fixture-fields/select',
    props: { optionsSource: { kind: 'dataSource', id: 'fixture-fields/options', params: { region: '"TR"' } } } }
  const options = [{ value: '06', label: { tr: 'Ankara' } }]
  const result = (region: string) => resolveSubmissionConfirmation({
    ...available,
    values: { name: '06' },
    restoreContributions: engine => { engine.setOptions(['name'], { kind: 'dataSource', id: 'fixture-fields/options', params: { region }, options }) },
  })
  expect(result('TR')).toMatchObject({ body: 'Yer Ankara' })
  expect(result('GB')).toMatchObject({ body: 'Yer ' })
})
