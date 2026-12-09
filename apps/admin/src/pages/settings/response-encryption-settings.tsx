import type { TenantResponseKeyCheck } from '@wrongform/sdk'
import { Button, Card } from '@wrongform/ui'
import { useId, useState } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function ResponseEncryptionSettings() {
  const { t, formatNumber } = useMessages()
  const client = useApi()
  const heading = useId()
  const { busy, error, run } = useAction()
  const [result, setResult] = useState<TenantResponseKeyCheck | null>(null)

  return <section aria-labelledby={heading}>
    <Card className="grid min-w-0 items-start gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="grid min-w-0 gap-2">
        <h2 id={heading} className="m-0 text-lg font-semibold">{t('responseKey.title')}</h2>
        <p className="m-0 text-sm text-(--wf-color-muted)">{t('responseKey.description')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
          setResult(null)
          setResult(await client.checkTenantResponseKey())
        })}>{t('responseKey.check')}</Button>
        {result?.status === 'uninitialized' && <Button disabled={busy} onClick={() => void run(async () => {
          setResult(await client.initializeTenantResponseKey())
        })}>{t('responseKey.initialize')}</Button>}
      </div>
      <div className="text-sm sm:col-span-2" aria-busy={busy}>
        <RequestError error={error} />
        <div role="status">{result && <p className="m-0">{result.status === 'ready'
          ? t('responseKey.ready', { version: formatNumber(result.version) })
          : t(result.status === 'uninitialized' ? 'responseKey.uninitialized' : 'responseKey.unavailable')}</p>}</div>
      </div>
    </Card>
  </section>
}
