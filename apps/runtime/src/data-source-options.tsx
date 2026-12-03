import type { FormViewProps } from '@wrongform/renderer'
import { createRespondentClient } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useEffect, useEffectEvent, useState } from 'react'
import { observeContribution } from './contribution-request.js'
import type { DraftSession } from './draft-runtime.js'

type Engine = Pick<FormViewProps['engine'], 'getOptionsRequest' | 'getState' | 'setOptions' | 'subscribe'>
type Path = Parameters<Engine['getOptionsRequest']>[0]
type Status = 'idle' | 'pending' | 'failed' | 'cleared'

export function DataSourceOptions({ engine, path, session: { id, token }, t, query = '' }: {
  readonly engine: Engine
  readonly path: Path
  readonly session: DraftSession
  readonly t: FormViewProps['t']
  readonly query?: string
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
        const request = engine.getOptionsRequest(path)
        return request?.kind === 'dataset' ? { ...request, q: query, values: engine.getState().values } : request
      },
      blocking() { setStatus('pending') },
      send: (request, signal) => request.kind === 'dataset'
        ? client.searchDatasetOptions(id, token, { path, q: request.q, values: request.values }, signal)
        : client.readOptions(id, token, request.id, path, request.params, signal),
      apply(request, options, signal) {
        const { clearedOptions } = engine.setOptions(path, request.kind === 'dataset'
          ? { kind: 'dataset', key: request.key, options } : { ...request, options })
        const cleared = clearedOptions?.some(clearedPath => JSON.stringify(clearedPath) === pathKey)
        if (cleared || !signal.aborted) setStatus(cleared ? 'cleared' : 'idle')
      },
      failed() { setStatus('failed') },
      reset() { setStatus('idle') },
    })
  }, [engine, pathKey, id, token, retry, query])

  return <>
    <span role="status" className={status === 'idle' ? 'sr-only' : 'text-sm text-(--wf-color-muted)'}>
      {status !== 'idle' ? t('options.' + status) : ''}
    </span>
    {status === 'failed' && <Button variant="ghost" onClick={() => { setRetry(previous => previous + 1) }}>{t('options.retry')}</Button>}
  </>
}
