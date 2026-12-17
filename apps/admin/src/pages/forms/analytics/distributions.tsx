import { Button, Card, Field, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { ChoiceCounts } from './choice-counts.js'

export function ResponseDistributions({ formId, version }: { readonly formId: string; readonly version?: number }) {
  const { t } = useMessages()
  const client = useApi()
  const [field, setField] = useState<string>()
  const load = useCallback((signal: AbortSignal) => client.formAnalyticsResponses(formId,
    { ...(version !== undefined && { version }), ...(field && { field }) }, signal), [client, field, formId, version])
  const [result, reload] = useResource(load, { keepPrevious: true })
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>
  const { distribution, fields, version: publication } = result.value
  if (!distribution) return <Card><p className="m-0">{t('analytics.responsesEmpty')}</p></Card>
  const loading = field !== undefined && field !== distribution.fieldId
  return <Card className="grid min-w-0 gap-4" aria-busy={loading}>
    <div className="grid gap-1">
      <h2 className="m-0 text-base font-semibold">{t('analytics.responses')}</h2>
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('analytics.responsesScope', { version: publication ?? '' })}</p>
    </div>
    <div className="max-w-sm">
      <Field label={t('analytics.field')}>
        {control => <Select triggerProps={control} value={field ?? distribution.fieldId} onValueChange={setField}
          options={fields.map(({ id, label }) => ({ value: id, label }))} />}
      </Field>
    </div>
    {loading ? <p role="status">{t('app.loading')}</p> : <ChoiceCounts choices={distribution.choices} />}
  </Card>
}
