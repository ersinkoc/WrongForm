import type { PresenceMember } from '@wrongform/builder-core'
import { newId, SecretKeyRing } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { PresenceHub } from './presence.js'

const tenantId = newId('tnt')
const formId = newId('frm')

function member(displayName: string): PresenceMember {
  return { connectionId: newId('wsc'), userId: newId('usr'), displayName, selection: [], view: 'design' }
}

test('shares only room-scoped encrypted presence and expires a missing process lease', async () => {
  const keys = new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 63) }])
  const changed = vi.fn()
  const source = member('Remote editor')
  const viewer = member('Viewer')
  const otherTenant = newId('tnt')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const now = Date.now()
    const destination = new PresenceHub(keys, async () => {}, changed)
    const sender = new PresenceHub(keys, async payloads => {
      for (const payload of payloads) {
        expect(payload).not.toContain(source.displayName)
        expect(payload).not.toContain(tenantId)
        destination.receive(payload)
      }
    }, () => {})
    destination.update(tenantId, formId, viewer)
    destination.update(otherTenant, formId, viewer)
    sender.update(tenantId, formId, source)
    await sender.stop()
    expect(destination.roster(tenantId, formId, viewer)).toEqual([viewer, source])
    expect(destination.roster(otherTenant, formId, viewer)).toEqual([viewer])

    vi.setSystemTime(now + 4_000)
    sender.update(tenantId, formId, source)
    await sender.stop()
    vi.setSystemTime(now + 10_000)
    destination.expire()
    expect(destination.roster(tenantId, formId, viewer)).toEqual([viewer, source])

    changed.mockClear()
    vi.setSystemTime(now + 14_000)
    destination.expire()
    expect(changed).toHaveBeenCalledExactlyOnceWith(tenantId, formId)
    expect(destination.roster(tenantId, formId, viewer)).toEqual([viewer])
  } finally { vi.useRealTimers() }
})
