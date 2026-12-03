import { WrongformApiError } from '@wrongform/sdk'
import type { FormLink, FormMetadata } from '@wrongform/sdk'
import { Badge, Button, CloseIcon, Dialog, IconButton, Tabs } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { formBuilderPath, formDetailsPath, navigate, useRoute } from '../../router.js'
import { BulkLinksDialog } from './bulk-links-dialog.js'
import { FormEmbedCode } from './embed-code.js'
import { LinkAddress } from './link-address.js'
import { linkKindMessage, LinkSettings, RevokeLink } from './link-settings.js'

type LinkPage = { readonly items: readonly FormLink[]; readonly nextCursor: string | null }

export function FormShareDialog({ form }: { readonly form: FormMetadata }) {
  const { t } = useMessages()
  const fromPublish = useRoute().searchParams.get('share') === '1'
  const [open, setOpen] = useState(fromPublish)
  return <Dialog.Root open={open} onOpenChange={next => {
    setOpen(next)
    if (!next && fromPublish) navigate(formDetailsPath(form.id), true)
  }}>
    <Dialog.Trigger asChild><Button variant="secondary">{t('share.open')}</Button></Dialog.Trigger>
    {open && <Dialog.Content portalContainer={document.body} className="gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <Dialog.Title>{t('share.title')}</Dialog.Title>
          <Dialog.Description>{form.title}</Dialog.Description>
        </div>
        <Dialog.Close asChild><IconButton label={t('share.close')}><CloseIcon /></IconButton></Dialog.Close>
      </header>
      <ShareLinks form={form} />
    </Dialog.Content>}
  </Dialog.Root>
}

function ShareLinks({ form }: { readonly form: FormMetadata }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.formLinks(form.id, null, signal), [client, form.id])
  const [result, refresh] = useResource(load)
  if (result.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (result.kind === 'error') return <div><RequestError error={result.error} /><Button onClick={refresh}>{t('app.retry')}</Button></div>
  return <LinkList form={form} initial={result.value} refresh={refresh} />
}

function LinkList({ form, initial, refresh }: { readonly form: FormMetadata; readonly initial: LinkPage; readonly refresh: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const [list, setList] = useState(initial)
  const { busy, error, run } = useAction()
  const defaultLink = list.items.find(link => link.kind === 'public')
  const others = list.items.filter(link => link.kind !== 'public')
  const canEdit = useWorkspacePermission('forms:edit', form.workspaceId)
  const embedUrl = form.status === 'published' && defaultLink?.status === 'active' ? defaultLink.publicUrl : null
  function addLinks(updates: readonly FormLink[]) {
    setList(previous => {
      const byId = new Map(updates.map(item => [item.id, item]))
      const known = new Set(previous.items.map(item => item.id))
      const [first, ...remainder] = previous.items.map(item => byId.get(item.id) ?? item)
      const created = updates.filter(item => !known.has(item.id)).toReversed()
      return { ...previous, items: first ? [first, ...created, ...remainder] : created }
    })
  }
  const onChange = (link: FormLink) => addLinks([link])
  const actions = { formId: form.id, onChange, refresh }
  const links = <div className="grid min-w-0 gap-5">
    {defaultLink && <section aria-label={t('share.public')} className="grid min-w-0 gap-4 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-4">
      <LinkOverview link={defaultLink} />
      {form.status !== 'published' && <p className="m-0 text-sm text-(--wf-color-muted)">{t(form.status === 'draft' ? 'share.publishFirst' : 'share.formClosed')}</p>}
      {defaultLink.publicUrl && <LinkAddress key={defaultLink.publicUrl} url={defaultLink.publicUrl} />}
      <LinkControls link={defaultLink} {...actions} />
    </section>}
    <section className="grid min-w-0 gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">{t('share.restricted')}</h3>
        <div className="flex flex-wrap gap-2">
          <BulkLinksDialog formId={form.id} onCreated={addLinks} />
          <LinkSettings {...actions} />
        </div>
      </header>
      {others.length ? <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {others.map(link => <li key={link.id} className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) p-3">
          <LinkOverview link={link} />
          <LinkControls link={link} {...actions} />
        </li>)}
      </ul> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('share.empty')}</p>}
      <RequestError error={error} />
      {list.nextCursor && <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => {
        void run(async () => {
          const next = await client.formLinks(form.id, list.nextCursor)
          setList(previous => {
            const ids = new Set(previous.items.map(link => link.id))
            return { items: [...previous.items, ...next.items.filter(link => !ids.has(link.id))], nextCursor: next.nextCursor }
          })
        })
      }}>{t('share.more')}</Button>}
    </section>
  </div>
  if (!embedUrl) return links
  return <Tabs.Root defaultValue="links">
    <Tabs.List aria-label={t('share.title')} className="mb-4">
      <Tabs.Trigger value="links">{t('embed.links')}</Tabs.Trigger>
      <Tabs.Trigger value="embed">{t('embed.tab')}</Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value="links">{links}</Tabs.Content>
    <Tabs.Content value="embed">
      <FormEmbedCode url={embedUrl} title={form.title} editorHref={canEdit ? formBuilderPath(form.id) : undefined} />
    </Tabs.Content>
  </Tabs.Root>
}

function LinkOverview({ link }: { readonly link: FormLink }) {
  const { t, locale } = useMessages()
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <div className="grid min-w-0 gap-1">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{t(linkKindMessage[link.kind])}</strong>
      <Badge aria-live="polite" tone={link.status === 'active' ? 'success' : 'neutral'}>{t(`share.status.${link.status}`)}</Badge>
    </div>
    {link.recipient && <p className="m-0 text-sm wrap-anywhere">{link.recipient.name && `${link.recipient.name} · `}{link.recipient.email}</p>}
    <p className="m-0 text-sm text-(--wf-color-muted)">{t(link.maxSubmissions === null ? 'share.useCount' : 'share.limitedCount', {
      used: link.usedCount, limit: link.maxSubmissions ?? 0,
    })}</p>
    {link.opensAt && <p className="m-0 text-sm text-(--wf-color-muted)">{t('share.opensOn', { date: formatter.format(new Date(link.opensAt)) })}</p>}
    {link.closesAt && <p className="m-0 text-sm text-(--wf-color-muted)">{t('share.closesOn', { date: formatter.format(new Date(link.closesAt)) })}</p>}
  </div>
}

function LinkControls({ formId, link, onChange, refresh }: {
  readonly formId: string
  readonly link: FormLink
  readonly onChange: (link: FormLink) => void
  readonly refresh: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  if (link.status === 'revoked') return null
  const pause = link.status === 'active'
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  return <div className="grid gap-2">
    {stale ? <p role="alert" className="m-0 text-sm">{t('share.stale')}</p> : <RequestError error={error} />}
    <div className="flex flex-wrap gap-2">
      <LinkSettings current={link} formId={formId} onChange={onChange} refresh={refresh} />
      {stale ? <Button variant="secondary" onClick={refresh}>{t('app.retry')}</Button> : <Button variant="ghost" disabled={busy} onClick={() => {
        void run(async () => onChange(await client.updateFormLink(formId, link.id, { status: pause ? 'paused' : 'active' }, link.etag)))
      }}>{t(pause ? 'share.pause' : 'share.activate')}</Button>}
      {link.kind !== 'public' && <RevokeLink current={link} formId={formId} onChange={onChange} refresh={refresh} />}
    </div>
  </div>
}
