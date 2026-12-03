import { emptySchema, newId } from '@wrongform/kernel'
import type { FormSchema, Node } from '@wrongform/builder-core'
import { expect, test } from 'vitest'
import type { StoredRespondent } from '../respondent/session-access.js'
import { validateEditedSubmissionFiles } from './submission-files.js'
import { submissionValueChanges } from './value-changes.js'

function schemaWith(children: readonly Node['id'][], nodes: readonly Node[]): FormSchema {
  const base = emptySchema('en')
  return { ...base, pages: base.pages.map(page => ({ ...page, children: [...children] })), nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
}

test('compares repeat paths and masks sensitive cells even when a row is removed', () => {
  const name = newId('nd')
  const secret = newId('nd')
  const list = newId('nd')
  const base = { typeVersion: 1, props: {}, layout: { span: 12 } } as const
  const schema = schemaWith([list], [
    { ...base, id: name, key: 'name', kind: 'field', type: 'core-fields/text' },
    { ...base, id: secret, key: 'secret', kind: 'field', type: 'core-fields/text', sensitive: true },
    { ...base, id: list, key: 'members', kind: 'repeat', type: 'core-fields/repeat', children: [name, secret] },
  ])
  const before = { members: [{ name: { first: 'Ada', last: 'Review' }, secret: 'private' }, { name: 'Clara', secret: 'removed' }] }
  const after = { members: [{ name: { last: 'Review', first: 'Ada' }, secret: 'updated' }] }
  expect(submissionValueChanges(schema, before, after)).toEqual([
    { key: 'members.$count', from: 2, to: 1 },
    { key: 'members[1].secret', from: '[REDACTED]', to: '[REDACTED]' },
    { key: 'members[2].name', from: 'Clara', to: null },
    { key: 'members[2].secret', from: '[REDACTED]', to: '[REDACTED]' },
  ])
})

test('keeps a previously submitted attachment at its field path and rejects introduced or moved references', () => {
  const first = newId('nd')
  const second = newId('nd')
  const config = { kind: 'field', type: 'core-fields/file', typeVersion: 1, props: { maxSizeMb: 1, maxFiles: 1, accept: ['.txt'] },
    layout: { span: 12 } } as const
  const schema = schemaWith([first, second], [{ ...config, id: first, key: 'first' }, { ...config, id: second, key: 'second' }])
  const now = new Date('2026-03-16T12:15:00Z')
  const respondent: StoredRespondent = {
    form: { id: newId('frm'), title: 'Request', version: 1, versionId: newId('fv'), schema, pluginLock: {} },
    link: { tenantId: newId('tnt'), id: newId('lnk'), kind: 'public' }, verified: {},
    session: { id: newId('rs'), locale: 'en', nowAnchor: now, expiresAt: now, initialValues: {}, lockedKeys: [], linkContext: { prefill: {}, url: {} } },
  }
  const ref = { fileId: newId('fil'), name: 'request.txt', mime: 'text/plain', size: 12 }
  const original = { first: ref }
  expect(() => validateEditedSubmissionFiles(respondent, original, { first: ref })).not.toThrow()
  expect(() => validateEditedSubmissionFiles(respondent, original, {})).not.toThrow()
  for (const edited of [{ first: { ...ref, fileId: newId('fil') } }, { second: ref }, { first: { ...ref, size: 13 } }]) {
    expect(() => validateEditedSubmissionFiles(respondent, original, edited)).toThrow(expect.objectContaining({ code: 'validation.submission_file' }))
  }
})
