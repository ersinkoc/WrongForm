import type { RespondentDraft } from '@wrongform/sdk'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createDraftAutosave } from './draft-autosave.js'
import type { DraftStatus } from './draft-autosave.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function deferredWrite() {
  let complete = () => {}
  const promise = new Promise<void>(resolve => { complete = resolve })
  return { promise, resolve: complete }
}

function fixture() {
  let draft: RespondentDraft = { pageId: 'pg_1', values: {} }
  let online = true
  const send = vi.fn<(draft: RespondentDraft, keepalive: boolean) => Promise<void>>().mockResolvedValue(undefined)
  const status = vi.fn<(status: DraftStatus) => void>()
  const saver = createDraftAutosave({ read: () => draft, online: () => online, send, status })
  return { send, status, saver,
    update(values: RespondentDraft['values'], pageId = 'pg_1') { draft = { pageId, values } },
    setOnline(value: boolean) { online = value },
  }
}

test('debounces edits and saves page changes immediately with the latest answers', async () => {
  const { saver, send, status, update } = fixture()
  update({ answer: 'First' })
  saver.markDirty()
  await vi.advanceTimersByTimeAsync(1_750)
  update({ answer: 'Latest' })
  saver.markDirty()
  await vi.advanceTimersByTimeAsync(1_999)
  expect(send).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(send).toHaveBeenLastCalledWith({ pageId: 'pg_1', values: { answer: 'Latest' } }, false)
  expect(status).toHaveBeenLastCalledWith('saved')
  update({ answer: 'Latest' }, 'pg_2')
  saver.markDirty(true)
  expect(send).toHaveBeenLastCalledWith({ pageId: 'pg_2', values: { answer: 'Latest' } }, false)
})

test('serializes saved revisions and sends the newest in-memory draft after reconnecting', async () => {
  const { saver, send, status, update, setOnline } = fixture()
  const first = deferredWrite()
  send.mockReturnValueOnce(first.promise)
  update({ answer: 'First' })
  saver.markDirty(true)
  update({ answer: 'Second' }, 'pg_2')
  saver.markDirty(true)
  expect(send).toHaveBeenCalledTimes(1)
  setOnline(false)
  first.resolve()
  await vi.advanceTimersByTimeAsync(1)
  expect(send).toHaveBeenCalledTimes(1)
  expect(status).toHaveBeenLastCalledWith('offline')
  update({ answer: 'Last edited offline' }, 'pg_2')
  saver.markDirty()
  setOnline(true)
  await expect(saver.flush()).resolves.toBe(true)
  expect(send).toHaveBeenLastCalledWith({ pageId: 'pg_2', values: { answer: 'Last edited offline' } }, false)
  expect(status).toHaveBeenLastCalledWith('saved')
})

test('retries failed writes and uses a bounded keepalive request without superseding an active write', async () => {
  const { saver, send, status, update } = fixture()
  send.mockRejectedValueOnce(new Error('Network failed'))
  update({ answer: 'Retry' })
  saver.markDirty()
  await expect(saver.flush()).resolves.toBe(false)
  expect(status).toHaveBeenLastCalledWith('failed')
  await expect(saver.flush(true)).resolves.toBe(true)
  expect(send).toHaveBeenLastCalledWith({ pageId: 'pg_1', values: { answer: 'Retry' } }, true)
  update({ answer: 'İ'.repeat(65_536) })
  saver.markDirty()
  await expect(saver.flush(true)).resolves.toBe(false)
  expect(send).toHaveBeenCalledTimes(2)
  const current = deferredWrite()
  send.mockReturnValueOnce(current.promise)
  const active = saver.flush()
  expect(send).toHaveBeenCalledTimes(3)
  update({ answer: 'Newest' })
  saver.markDirty()
  await expect(saver.flush(true)).resolves.toBe(false)
  expect(send).toHaveBeenCalledTimes(3)
  current.resolve()
  await active
  await expect(saver.flush(true)).resolves.toBe(true)
  expect(send).toHaveBeenLastCalledWith({ pageId: 'pg_1', values: { answer: 'Newest' } }, true)
  saver.dispose()
})
