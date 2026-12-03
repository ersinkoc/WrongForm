import type { WebhookSettings } from '@wrongform/sdk'
import { Button, Card, EmptyState, Tabs } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { Link, navigate, useRoute, webhookEndpointPath, webhooksPath } from '../../../router.js'
import { DeliveryDetail, DeliveryHistory } from './delivery-history.js'
import { WebhookEditor, WebhookStatus } from './endpoint-editor.js'

function Endpoints({ initial, firstCursor, archived }: {
  readonly initial: readonly WebhookSettings[]
  readonly firstCursor: string | null
  readonly archived: boolean
}) {
  const { t } = useMessages()
  const client = useApi()
  const [items, setItems] = useState(initial)
  const [cursor, setCursor] = useState(firstCursor)
  const { busy, error, run } = useAction()
  if (!items.length) return <Card><EmptyState title={t(archived ? 'webhooks.noArchive' : 'webhooks.empty')}
    {...(!archived && { description: t('webhooks.emptyHint') })} /></Card>
  return <div className="grid gap-3">
    <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2 2xl:grid-cols-3">
      {items.map(item => <li className="min-w-0" key={item.id}>
        <Link href={webhookEndpointPath(item.id)} className="group grid min-w-0 gap-2 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-inherit no-underline transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-focus)">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 wrap-anywhere font-semibold group-hover:underline">{item.name}</span>
            <WebhookStatus status={item.status} />
          </div>
          <p className="m-0 truncate text-sm text-(--wf-color-muted)" dir="ltr">{URL.parse(item.url)?.hostname ?? item.url}</p>
        </Link>
      </li>)}
    </ul>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const { items, nextCursor } = await client.webhooks(archived, cursor)
      setItems(previous => [...previous, ...items])
      setCursor(nextCursor)
    })}>{t('webhooks.more')}</Button>}
  </div>
}

function EndpointList({ archived }: { readonly archived: boolean }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.webhooks(archived, null, signal), [client, archived])
  const [list, reload] = useResource(query)
  if (list.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (list.kind === 'error') return <><RequestError error={list.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>
  return <Endpoints initial={list.value.items} firstCursor={list.value.nextCursor} archived={archived} />
}

function ExistingWebhook({ id, back, history, delivery }: {
  readonly id: string
  readonly back: () => void
  readonly history: boolean
  readonly delivery: string | null
}) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.webhook(id, signal), [client, id])
  const [webhook, reload] = useResource(query)
  if (webhook.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (webhook.kind === 'error') return <>
    <RequestError error={webhook.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    <Button variant="ghost" onClick={back}>{t('webhooks.back')}</Button>
  </>
  if (history) return delivery
    ? <DeliveryDetail key={delivery} endpoint={id} id={delivery} active={webhook.value.value.status === 'active'} />
    : <DeliveryHistory endpoint={id} />
  return <WebhookEditor initial={webhook.value} back={back} onCreated={() => undefined} />
}

export default function Webhooks() {
  const { t } = useMessages()
  const route = useRoute()
  const selected = route.searchParams.get('endpoint')
  const back = () => navigate(webhooksPath)
  if (selected) return <ExistingWebhook key={selected} id={selected} back={back}
    history={route.searchParams.get('view') === 'deliveries'} delivery={route.searchParams.get('delivery')} />
  if (route.searchParams.has('new')) return <WebhookEditor back={back} onCreated={id => navigate(webhookEndpointPath(id), true)} />
  return <>
    <div className="flex w-full flex-wrap items-center justify-between gap-3">
      <PageHeading>{t('navigation.webhooks')}</PageHeading>
      <Button onClick={() => navigate(webhooksPath + '?new=1')}>{t('webhooks.create')}</Button>
    </div>
    <Tabs.Root defaultValue="current" className="w-full min-w-0">
      <Tabs.List aria-label={t('navigation.webhooks')} className="mb-3">
        <Tabs.Trigger value="current">{t('webhooks.current')}</Tabs.Trigger>
        <Tabs.Trigger value="archive">{t('webhooks.archived')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="current"><EndpointList archived={false} /></Tabs.Content>
      <Tabs.Content value="archive"><EndpointList archived /></Tabs.Content>
    </Tabs.Root>
  </>
}
