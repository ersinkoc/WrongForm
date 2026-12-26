import type { DomainRecord } from '@wrongform/sdk'
import { Button, Card, EmptyState, Field, Input, Tabs } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { domainsPath, Link, navigate, useRoute } from '../../../router.js'
import { DomainRecordView, DomainStatus } from './domain-record.js'

function domainPath(id: string) { return domainsPath + '?' + new URLSearchParams({ domain: id }) }

function CreateDomain({ back }: { readonly back: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const keyFor = useCreationKey()
  const [hostname, setHostname] = useState('')
  const { busy, error, run } = useAction()
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PageHeading>{t('domains.create')}</PageHeading>
      <Button variant="secondary" onClick={back}>{t('domains.back')}</Button>
    </div>
    <Card className="w-full max-w-xl">
      <form className="grid min-w-0 gap-4" onSubmit={event => {
        event.preventDefault()
        const normalized = hostname.trim()
        if (!normalized || busy) return
        void run(async () => {
          const created = await client.createDomain(normalized, keyFor(normalized))
          navigate(domainPath(created.value.id), true)
        })
      }}>
        <Field label={t('domains.hostname')} description={t('domains.hostnameHelp')} required>
          {control => <Input {...control} value={hostname} maxLength={1024} disabled={busy} dir="ltr" spellCheck={false}
            autoCapitalize="none" inputMode="url" placeholder="forms.example.org" onChange={event => setHostname(event.currentTarget.value)} />}
        </Field>
        <RequestError error={error} />
        <Button type="submit" className="justify-self-start" disabled={busy || !hostname.trim()}>{t('domains.create')}</Button>
      </form>
    </Card>
  </>
}

function DomainCards({ items: initial, cursor: firstCursor, archived }: {
  readonly items: readonly DomainRecord[]
  readonly cursor: string | null
  readonly archived: boolean
}) {
  const { t } = useMessages()
  const client = useApi()
  const [items, setItems] = useState(initial)
  const [cursor, setCursor] = useState(firstCursor)
  const { busy, error, run } = useAction()
  if (!items.length) return <Card><EmptyState title={t(archived ? 'domains.noArchived' : 'domains.empty')}
    description={!archived && t('domains.emptyHelp')} /></Card>
  return <div className="grid gap-3">
    <ul className="m-0 grid min-w-0 list-none gap-3 p-0 md:grid-cols-2 2xl:grid-cols-3">
      {items.map(item => <li key={item.id} className="min-w-0">
        <Link href={domainPath(item.id)} className="group flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-inherit no-underline transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-focus)">
          <strong className="min-w-0 wrap-anywhere group-hover:underline">{item.hostname}</strong><DomainStatus domain={item} />
        </Link>
      </li>)}
    </ul>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const result = await client.domains(archived, cursor)
      setItems(previous => [...previous, ...result.items])
      setCursor(result.nextCursor)
    })}>{t('domains.more')}</Button>}
  </div>
}

function DomainList({ archived }: { readonly archived: boolean }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.domains(archived, null, signal), [client, archived])
  const [result, reload] = useResource(query)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>
  return <DomainCards items={result.value.items} cursor={result.value.nextCursor} archived={archived} />
}

function DomainRoute({ id, back }: { readonly id: string; readonly back: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.domain(id, signal), [client, id])
  const [result, reload] = useResource(query)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    <Button variant="ghost" onClick={back}>{t('domains.back')}</Button></>
  return <DomainRecordView initial={result.value} back={back} />
}

export default function Domains() {
  const { t } = useMessages()
  const route = useRoute()
  const selected = route.searchParams.get('domain')
  const back = () => navigate(domainsPath)
  if (selected) return <DomainRoute key={selected} id={selected} back={back} />
  if (route.searchParams.has('new')) return <CreateDomain back={back} />
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PageHeading>{t('navigation.domains')}</PageHeading>
      <Button onClick={() => navigate(domainsPath + '?new=1')}>{t('domains.create')}</Button>
    </div>
    <Tabs.Root defaultValue="active">
      <Tabs.List aria-label={t('navigation.domains')} className="mb-4">
        <Tabs.Trigger value="active">{t('domains.active')}</Tabs.Trigger>
        <Tabs.Trigger value="archived">{t('domains.archived')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="active"><DomainList archived={false} /></Tabs.Content>
      <Tabs.Content value="archived"><DomainList archived /></Tabs.Content>
    </Tabs.Root>
  </>
}
