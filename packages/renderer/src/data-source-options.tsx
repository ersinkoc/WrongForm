import type { Option } from '@wrongform/schema'
import type { FormViewProps } from './form-view.js'
import { Button } from '@wrongform/ui'
import { useEffect, useEffectEvent, useState } from 'react'
import { observeContribution } from './contribution-request.js'

type Engine = Pick<FormViewProps['engine'], 'getOptionsRequest' | 'getState' | 'setOptions' | 'subscribe'>
type Path = Parameters<Engine['getOptionsRequest']>[0]
type Status = 'idle' | 'pending' | 'failed' | 'cleared'

type Source = NonNullable<ReturnType<Engine['getOptionsRequest']>>
type DatasetRequest = Extract<Source, { kind: 'dataset' }> & { readonly q: string; readonly values: ReturnType<Engine['getState']>['values'] }
export type LoadFieldOptions = (path: Path, request: DatasetRequest | Extract<Source, { kind: 'dataSource' }>, signal: AbortSignal) => Promise<readonly Option[]>

export function DataSourceOptions({ engine, path, loadOptions, t, query = '' }: {
  readonly engine: Engine
  readonly path: Path
  readonly loadOptions: LoadFieldOptions
  readonly t: FormViewProps['t']
  readonly query?: string
}) {
  const [status, setStatus] = useState<Status>('idle')
  const [retry, setRetry] = useState(0)
  const pathKey = JSON.stringify(path)
  const currentPath = useEffectEvent(() => path)

  useEffect(() => {
    const path = currentPath()
    return observeContribution(engine, {
      read() {
        const request = engine.getOptionsRequest(path)
        return request?.kind === 'dataset' ? { ...request, q: query, values: engine.getState().values } : request
      },
      blocking() { setStatus('pending') },
      send: (request, signal) => loadOptions(path, request, signal),
      apply(request, options, signal) {
        const { clearedOptions } = engine.setOptions(path, request.kind === 'dataset'
          ? { kind: 'dataset', key: request.key, options } : { ...request, options })
        const cleared = clearedOptions?.some(clearedPath => JSON.stringify(clearedPath) === pathKey)
        if (cleared || !signal.aborted) setStatus(cleared ? 'cleared' : 'idle')
      },
      failed() { setStatus('failed') },
      reset() { setStatus('idle') },
    })
  }, [engine, pathKey, loadOptions, retry, query])

  return <>
    <span role="status" className={status === 'idle' ? 'sr-only' : 'text-sm text-(--wf-color-muted)'}>
      {status !== 'idle' ? t('options.' + status) : ''}
    </span>
    {status === 'failed' && <Button type="button" variant="ghost" onClick={() => { setRetry(previous => previous + 1) }}>{t('options.retry')}</Button>}
  </>
}
