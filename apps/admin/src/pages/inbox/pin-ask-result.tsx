import type { AskAggregateResponse } from '@wrongform/sdk'
import { Button, Field, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useCurrentUserId, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { dashboardPath, dashboardsPath, Link } from '../../router.js'
import { firstFreeCell } from '../dashboards/grid.js'

export function PinAskResult({ formId, workspaceId, pin }: {
  readonly formId: string
  readonly workspaceId?: string
  readonly pin: NonNullable<AskAggregateResponse['pin']>
}) {
  const { t } = useMessages()
  const client = useApi()
  const ownerId = useCurrentUserId()
  const [widgetId] = useState(() => crypto.randomUUID())
  const [choosing, setChoosing] = useState(false)
  const [selection, select] = useState('')
  const [pinnedDashboard, setPinnedDashboard] = useState<string>()
  const [noRoom, setNoRoom] = useState(false)
  const { busy, error, run } = useAction()
  const load = useCallback(async (signal: AbortSignal) => {
    if (!choosing || !ownerId) return null
    const records = await collectPages((cursor, request) => client.dashboards(cursor, request), signal)
    return records.filter(item => item.createdBy === ownerId && (!item.workspaceId || item.workspaceId === workspaceId))
  }, [choosing, client, ownerId, workspaceId])
  const [dashboards, reload] = useResource(load)
  if (pinnedDashboard) return <p className="m-0 text-sm" role="status">{t('dashboards.questionPinned')}{' '}
    <Link href={dashboardPath(pinnedDashboard)} className="font-medium text-(--wf-color-primary) underline underline-offset-4">
      {t('dashboards.openDashboard')}
    </Link>
  </p>
  if (!choosing) return <Button type="button" className="justify-self-start" variant="secondary" onClick={() => setChoosing(true)}>
    {t('dashboards.pinQuestion')}
  </Button>
  if (dashboards.kind === 'error') return <div className="grid justify-items-start gap-2">
    <RequestError error={dashboards.error} /><Button type="button" variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  if (dashboards.kind === 'loading' || !dashboards.value) return <p role="status">{t('app.loading')}</p>
  const options = dashboards.value
  const dashboard = options.find(item => item.id === selection) ?? options[0]
  if (!dashboard) return <p className="m-0 text-sm text-(--wf-color-muted)">{t('dashboards.noPinDashboards')}{' '}
    <Link href={dashboardsPath} className="font-medium text-(--wf-color-primary) underline underline-offset-4">{t('dashboards.title')}</Link>
  </p>
  return <form className="grid gap-3" onSubmit={event => {
    event.preventDefault()
    setNoRoom(false)
    void run(async () => {
      const { value, etag } = await client.dashboard(dashboard.id)
      const { definition } = value
      if (!definition.widgets.some(widget => widget.id === widgetId)) {
        const cell = firstFreeCell(definition.layout, 8, 5)
        if (!cell) { setNoRoom(true); return }
        await client.updateDashboard(dashboard.id, { ...definition,
          layout: [...definition.layout, { ...cell, widgetId }],
          widgets: [...definition.widgets, { id: widgetId, type: 'analytics/ask', config: { formId, pin } }],
        }, etag)
      }
      setPinnedDashboard(dashboard.id)
    })
  }}>
    <Field label={t('dashboards.pinDestination')}>{control => <Select triggerProps={control} disabled={busy}
      value={dashboard.id} onValueChange={value => { setNoRoom(false); select(value) }}
      options={options.map(item => ({ value: item.id, label: item.name }))} />}</Field>
    {noRoom && <p className="m-0 text-sm" role="alert">{t('dashboards.noRoom')}</p>}
    <RequestError error={error} />
    <Button className="justify-self-start" type="submit" disabled={busy}>{t('dashboards.pinQuestion')}</Button>
  </form>
}
