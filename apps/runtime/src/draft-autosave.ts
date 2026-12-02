import type { RespondentDraft } from '@wrongform/sdk'

export type DraftStatus = 'pending' | 'saving' | 'saved' | 'offline' | 'failed'

export function createDraftAutosave({ read, online, send, status }: {
  readonly read: () => RespondentDraft
  readonly online: () => boolean
  readonly send: (draft: RespondentDraft, keepalive: boolean) => Promise<void>
  readonly status: (status: DraftStatus) => void
}) {
  let dirty = false
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let active: Promise<boolean> | undefined

  function clearTimer(): void {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  async function flush(keepalive = false): Promise<boolean> {
    if (disposed) return false
    if (active) {
      if (keepalive) return false
      await active
      return flush()
    }
    if (!dirty) return true
    if (!online()) {
      status('offline')
      return false
    }
    let draft: RespondentDraft
    try { draft = read() } catch {
      status('failed')
      return false
    }
    if (keepalive && new TextEncoder().encode(JSON.stringify(draft)).byteLength > 64 * 1_024) return false
    clearTimer()
    dirty = false
    status('saving')
    active = send(draft, keepalive).then(() => {
      if (!disposed && !dirty) status('saved')
      return true
    }, () => {
      dirty = true
      if (!disposed) status(online() ? 'failed' : 'offline')
      return false
    }).finally(() => { active = undefined })
    return active
  }

  return {
    flush,
    markDirty(immediate = false) {
      if (disposed) return
      dirty = true
      clearTimer()
      if (!online()) {
        status('offline')
        return
      }
      if (immediate) void flush()
      else {
        status('pending')
        timer = setTimeout(() => { void flush() }, 2_000)
      }
    },
    dispose() {
      disposed = true
      clearTimer()
    },
  }
}
