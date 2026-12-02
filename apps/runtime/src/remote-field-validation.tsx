import { createRespondentClient } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useEffect, useEffectEvent, useState } from 'react'
import type { FormViewProps } from '@wrongform/renderer'
import { observeContribution } from './contribution-request.js'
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
    return observeContribution(engine, {
      read() {
        const request = engine.getRemoteRequest(validatorId, path)
        return request && hasAnswer(request) ? request : undefined
      },
      blocking(request) {
        setStatus('pending')
        engine.setRemote(validatorId, path, { status: 'pending', valid: null, data: null }, request)
      },
      send: (request, signal) => client.validateRemote(id, token, { validatorId, path, params: request.params }, signal),
      apply(request, { messageKey, ...result }, signal) {
        engine.setRemote(validatorId, path, { ...result, ...(messageKey !== undefined && { messageKey }) }, request)
        if (signal.aborted) return
        engine.validate({ path })
        setStatus('idle')
      },
      failed(request, signal) {
        engine.setRemote(validatorId, path, { status: 'error', valid: null, data: null }, request)
        if (signal.aborted) return
        engine.validate({ path })
        setStatus('failed')
      },
      reset() { setStatus('idle') },
    })
  }, [engine, pathKey, validatorId, id, token, retry])

  return <>
    <span role="status" className={status === 'pending' ? 'text-sm text-(--wf-color-muted)' : 'sr-only'}>
      {status === 'pending' ? t('remote.checking') : ''}
    </span>
    {status === 'failed' && <Button variant="ghost" onClick={() => { setRetry(previous => previous + 1) }}>{t('remote.retry')}</Button>}
  </>
}
