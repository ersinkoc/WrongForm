import { createRespondentClient } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useEffect, useEffectEvent, useState } from 'react'
import type { FormViewProps } from '@wrongform/renderer'
import type { DraftSession } from './draft-runtime.js'

type Engine = FormViewProps['engine']
type Path = Parameters<Engine['getOptionsRequest']>[0]
type Request = NonNullable<ReturnType<Engine['getRemoteRequest']>>
type Status = 'idle' | 'pending' | 'failed'

function hasAnswer({ value }: Request) {
  return value !== null && value !== '' && (!Array.isArray(value) || value.length > 0)
}

export function RemoteFieldValidation({ engine, path, validatorId, session: { id, token }, t }: {
  readonly engine: Engine
  readonly path: Path
  readonly validatorId: string
  readonly session: DraftSession
  readonly t: FormViewProps['t']
}) {
  const [status, setStatus] = useState<Status>('idle')
  const [retry, setRetry] = useState(0)
  const pathKey = JSON.stringify(path)
  const currentPath = useEffectEvent(() => path)

  useEffect(() => {
    const path = currentPath()
    const client = createRespondentClient()
    let signature: string | undefined
    let controller: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let failed = false

    function cancel() {
      clearTimeout(timer)
      controller?.abort()
    }

    function update() {
      const request = engine.getRemoteRequest(validatorId, path)
      const pending = request && hasAnswer(request) ? request : undefined
      const next = pending && JSON.stringify(pending)
      if (next === signature) return
      signature = next
      cancel()
      failed = false
      if (!pending) {
        setStatus('idle')
        return
      }
      const operation = new AbortController()
      controller = operation
      setStatus('pending')
      timer = setTimeout(() => { void check(pending, operation.signal) }, 300)
      engine.setRemote(validatorId, path, { status: 'pending', valid: null, data: null }, pending)
    }

    async function check(request: Request, signal: AbortSignal) {
      try {
        if (!navigator.onLine) throw new Error('Offline')
        const { messageKey, ...result } = await client.validateRemote(id, token, { validatorId, path, params: request.params }, signal)
        if (signal.aborted) return
        engine.setRemote(validatorId, path, { ...result, ...(messageKey !== undefined && { messageKey }) }, request)
        if (signal.aborted) return
        engine.validate({ path })
        setStatus('idle')
      } catch {
        if (signal.aborted) return
        failed = true
        engine.setRemote(validatorId, path, { status: 'error', valid: null, data: null }, request)
        if (signal.aborted) return
        engine.validate({ path })
        setStatus('failed')
      }
    }

    function reconnect() {
      if (!failed) return
      signature = undefined
      update()
    }

    const unsubscribe = engine.subscribe(update)
    window.addEventListener('online', reconnect)
    update()
    return () => {
      unsubscribe()
      cancel()
      window.removeEventListener('online', reconnect)
    }
  }, [engine, pathKey, validatorId, id, token, retry])

  return <>
    <span role="status" className={status === 'pending' ? 'text-sm text-(--wf-color-muted)' : 'sr-only'}>
      {status === 'pending' ? t('remote.checking') : ''}
    </span>
    {status === 'failed' && <Button variant="ghost" onClick={() => { setRetry(previous => previous + 1) }}>{t('remote.retry')}</Button>}
  </>
}
