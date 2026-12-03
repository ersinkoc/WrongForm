import { v } from '@oxog/vld'
import type { SubmissionContributionRequest } from '@wrongform/engine/submission'
import { createRegistryCatalog, RequestContextStore } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createSubmissionContributionResolver } from './submission-contributions.js'

const pluginId = 'fixture-options'
const validatorId = pluginId + '/check'
const enabled = new Set([pluginId])
const option = { value: '06', label: { en: 'Ankara' } }

function fixture() {
  const requests = new RequestContextStore()
  const registries = createRegistryCatalog(() => enabled)
  const paramsSchema = v.strictObject({ region: v.string().min(1) })
  const fetch = vi.fn(async () => [option])
  const run = vi.fn(async () => ({ valid: true, data: { jurisdiction: 'TR' } }))
  const dataSource = { name: 'cities', paramsSchema, fetch }
  const validator = { name: 'check', paramsSchema, timeoutMs: 200, run }
  registries.dataSources.register(pluginId, dataSource)
  registries.remoteValidators.register(pluginId, validator)
  const resolve = createSubmissionContributionResolver({ registries, requests })
  const scope = {
    link: { tenantId: 'tnt_fixture' },
    form: { versionId: 'fv_fixture', pluginLock: { [pluginId]: '1.0.0' } },
    session: { id: 'rs_fixture', locale: 'en' },
  }
  const withRequest = <Result>(callback: () => Result) => requests.run({
    tenantId: null, requestId: 'req_fixture', actor: null, locale: 'tr', now: new Date(),
    permissions: { tenant: new Set(), workspaces: new Map() },
  }, callback)
  return { registries, requests, fetch, run, resolve, scope, withRequest }
}

function engine(...pending: SubmissionContributionRequest[]) {
  return {
    getPendingSubmissionContribution: () => pending.shift(),
    prepareDatasetOptions: () => undefined,
    setOptions: vi.fn(),
    setRemote: vi.fn(),
  }
}

function validation(region = 'TR'): RemoteValidationRequest {
  return { kind: 'remote', request: { validatorId, path: ['address', 0, 'city'], value: '06', params: { region } } }
}

type RemoteValidationRequest = Extract<SubmissionContributionRequest, { kind: 'remote' }>

test('uses pinned providers with server-derived options and validation parameters', async () => {
  const { resolve, scope, fetch, run, withRequest, requests } = fixture()
  const cities = { kind: 'dataSource', id: pluginId + '/cities', params: { region: 'TR' } } as const
  const check = validation()
  const runner = engine({ kind: 'options', path: ['address', 0, 'city'], request: cities }, check)
  const actors: unknown[] = []
  fetch.mockImplementation(async () => { actors.push(requests.require().actor); return [option] })
  run.mockImplementation(async () => { actors.push(requests.require().actor); return { valid: true, data: { jurisdiction: 'TR' } } })
  await withRequest(() => resolve(runner, scope, enabled, new AbortController().signal))
  const context = { tenantId: scope.link.tenantId, locale: 'en', signal: expect.any(AbortSignal) }
  expect(fetch).toHaveBeenCalledExactlyOnceWith({ region: 'TR' }, context)
  expect(run).toHaveBeenCalledExactlyOnceWith({ region: 'TR' }, context)
  expect(actors).toEqual([{ kind: 'respondent', id: scope.session.id }, { kind: 'respondent', id: scope.session.id }])
  expect(runner.setOptions).toHaveBeenCalledExactlyOnceWith(['address', 0, 'city'], { ...cities, options: [option] })
  expect(runner.setRemote).toHaveBeenCalledExactlyOnceWith(validatorId, check.request.path,
    { status: 'done', valid: true, data: { jurisdiction: 'TR' } }, check.request)
})

test('reuses completed verification for ten minutes only in the same submission scope', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const { resolve, scope, run, withRequest } = fixture()
    const signal = new AbortController().signal
    const send = (target = scope, region = 'TR') => withRequest(() => resolve(engine(validation(region)), target, enabled, signal))
    const started = Date.now()
    await send()
    await send()
    expect(run).toHaveBeenCalledTimes(1)
    await send({ ...scope, link: { tenantId: 'tnt_other' } })
    await send({ ...scope, session: { ...scope.session, id: 'rs_other' } })
    await send({ ...scope, session: { ...scope.session, locale: 'tr' } })
    await send({ ...scope, form: { ...scope.form, versionId: 'fv_other' } })
    await send(scope, 'GB')
    expect(run).toHaveBeenCalledTimes(6)
    vi.setSystemTime(started + 599_999)
    await send()
    expect(run).toHaveBeenCalledTimes(6)
    vi.setSystemTime(started + 600_001)
    await send()
    expect(run).toHaveBeenCalledTimes(7)
  } finally { vi.useRealTimers() }
})

test('stops unavailable, invalid or excessive work and never caches aborted calls', async () => {
  const { resolve, scope, fetch, run, withRequest } = fixture()
  const signal = new AbortController().signal
  await expect(withRequest(() => resolve(engine(validation()), scope, new Set(), signal)))
    .rejects.toMatchObject({ code: 'plugin.unavailable' })
  await expect(withRequest(() => resolve(engine(validation('')), scope, enabled, signal)))
    .rejects.toMatchObject({ code: 'validation.remote_params', details: { issues: [{ path: ['address', 0, 'city'] }] } })
  expect(run).not.toHaveBeenCalled()
  const controller = new AbortController()
  run.mockImplementationOnce(async () => {
    controller.abort()
    return { valid: true, data: { jurisdiction: 'TR' } }
  })
  await expect(withRequest(() => resolve(engine(validation()), scope, enabled, controller.signal)))
    .rejects.toMatchObject({ code: 'plugin.unavailable' })
  await withRequest(() => resolve(engine(validation()), scope, enabled, signal))
  expect(run).toHaveBeenCalledTimes(2)
  const cities = { kind: 'options', path: ['city'], request: { kind: 'dataSource', id: pluginId + '/cities', params: { region: 'TR' } } } as const
  const many = engine(...Array.from({ length: 129 }, () => cities))
  await expect(withRequest(() => resolve(many, scope, enabled, signal))).rejects.toMatchObject({ code: 'plugin.unavailable' })
  expect(fetch).toHaveBeenCalledTimes(128)
})
