import type { ThemeSummary } from '@wrongform/sdk'
import { Button, Card, EmptyState, LayersIcon, Tabs } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { Link, navigate, themesPath, useRoute } from '../../../router.js'
import { ThemeEditor } from './theme-editor.js'

function themePath(id: string) {
  return themesPath + '?' + new URLSearchParams({ theme: id })
}

function ThemeCards({ items: initial, cursor: firstCursor, archived }: {
  readonly items: readonly ThemeSummary[]
  readonly cursor: string | null
  readonly archived: boolean
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [items, setItems] = useState(initial)
  const [cursor, setCursor] = useState(firstCursor)
  const { busy, error, run } = useAction()
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  if (!items.length) return <Card>
    <EmptyState title={t(archived ? 'themes.noArchive' : 'themes.empty')}
      {...(!archived && { description: t('themes.emptyHint') })} />
  </Card>
  return <div className="grid gap-3">
    <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2 2xl:grid-cols-3">
      {items.map(item => <li key={item.id} className="min-w-0">
        <Link href={themePath(item.id)} className="group flex min-w-0 items-center gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4 text-inherit no-underline transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--wf-color-focus)">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--wf-color-background) text-(--wf-color-primary)"><LayersIcon width={20} height={20} /></span>
          <span className="grid min-w-0 gap-1">
            <span className="wrap-anywhere font-semibold group-hover:underline">{item.name}</span>
            <time dateTime={item.updatedAt} className="text-sm text-(--wf-color-muted)">{date.format(new Date(item.updatedAt))}</time>
          </span>
        </Link>
      </li>)}
    </ul>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => void run(async () => {
      const { items, nextCursor } = await client.themes(archived, cursor)
      setItems(previous => [...previous, ...items])
      setCursor(nextCursor)
    })}>{t('themes.more')}</Button>}
  </div>
}

function ThemeList({ archived }: { readonly archived: boolean }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.themes(archived, null, signal), [client, archived])
  const [list, reload] = useResource(query)
  if (list.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (list.kind === 'error') return <><RequestError error={list.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>
  return <ThemeCards items={list.value.items} cursor={list.value.nextCursor} archived={archived} />
}

function ExistingTheme({ id, back }: { readonly id: string; readonly back: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.theme(id, signal), [client, id])
  const [theme, reload] = useResource(query)
  if (theme.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (theme.kind === 'error') return <><RequestError error={theme.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    <Button variant="ghost" onClick={back}>{t('themes.back')}</Button></>
  return <ThemeEditor initial={theme.value} back={back} onCreated={() => undefined} />
}

export default function ThemeSettings() {
  const { t } = useMessages()
  const route = useRoute()
  const selected = route.searchParams.get('theme')
  const back = () => navigate(themesPath)
  if (selected) return <ExistingTheme key={selected} id={selected} back={back} />
  if (route.searchParams.has('new')) return <ThemeEditor back={back} onCreated={id => navigate(themePath(id), true)} />
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <PageHeading>{t('navigation.themes')}</PageHeading>
      <Button onClick={() => navigate(themesPath + '?new=1')}>{t('themes.create')}</Button>
    </div>
    <Tabs.Root defaultValue="active" className="min-w-0">
      <Tabs.List aria-label={t('navigation.themes')} className="mb-3">
        <Tabs.Trigger value="active">{t('themes.active')}</Tabs.Trigger>
        <Tabs.Trigger value="archive">{t('themes.archived')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="active"><ThemeList archived={false} /></Tabs.Content>
      <Tabs.Content value="archive"><ThemeList archived /></Tabs.Content>
    </Tabs.Root>
  </>
}
