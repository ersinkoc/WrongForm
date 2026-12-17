import { webhookEventTypes, WrongformApiError } from '@wrongform/sdk'
import type { FormListRecord, Revision, WebhookInput, WebhookSettings } from '@wrongform/sdk'
import { Badge, Button, Card, CheckboxGroup, Field, Input, MultiSelect, RadioGroup } from '@wrongform/ui'
import { useCallback, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { Link, webhookHistoryPath } from '../../../router.js'

import { eventLabels } from './event-labels.js'

const statusMessage = {
  active: 'webhooks.active', paused: 'webhooks.paused', disabled: 'webhooks.disabled', archived: 'webhooks.archived',
} as const

export function WebhookStatus({ status }: { readonly status: WebhookSettings['status'] }) {
  const { t } = useMessages()
  return <Badge tone={status === 'active' ? 'success' : status === 'disabled' ? 'danger' : 'neutral'}>{t(statusMessage[status])}</Badge>
}

function draftFrom(record?: WebhookSettings): WebhookInput {
  return { name: record?.name ?? '', url: record?.url ?? '', events: record?.events ?? [], formIds: record?.formIds ?? null }
}

function endpoint(value: string) {
  const url = URL.parse(value)
  return url && url.protocol === 'https:' && !url.username && !url.password && !url.href.includes('#') && url.href.length <= 2048 ? url.href : undefined
}

function FormOptions({ selected, onChange, disabled }: {
  readonly selected: readonly string[]
  readonly onChange: (ids: string[]) => void
  readonly disabled: boolean
}) {
  const { t } = useMessages()
  const client = useApi()
  const query = useCallback((signal: AbortSignal) => client.forms(null, signal), [client])
  const [list, retry] = useResource(query)
  if (list.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (list.kind === 'error') return <div className="grid justify-items-start gap-2"><RequestError error={list.error} />
    <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></div>
  return <AvailableForms initial={list.value.items} firstCursor={list.value.nextCursor}
    selected={selected} onChange={onChange} disabled={disabled} />
}

function AvailableForms({ initial, firstCursor, selected, onChange, disabled }: {
  readonly initial: readonly FormListRecord[]
  readonly firstCursor: string | null
  readonly selected: readonly string[]
  readonly onChange: (ids: string[]) => void
  readonly disabled: boolean
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [items, setItems] = useState(initial)
  const [cursor, setCursor] = useState(firstCursor)
  const { busy, error, run } = useAction()
  const options = items.map(({ id, title }) => ({ value: id, label: title }))
  const known = new Set(items.map(item => item.id))
  for (const id of selected) if (!known.has(id)) options.push({ value: id, label: id })
  return <div className="grid min-w-0 justify-items-start gap-2">
    <Field label={t('webhooks.forms')} className="w-full">{control =>
      <MultiSelect triggerProps={{ id: control.id, disabled }} options={options} value={selected} locale={locale}
        placeholder={t('webhooks.chooseForms')} onValueChange={value => onChange(value.slice(0, 100))} />}</Field>
    <RequestError error={error} />
    {cursor && <Button variant="secondary" disabled={disabled || busy} onClick={() => void run(async () => {
      const { items, nextCursor } = await client.forms(cursor)
      setItems(previous => [...previous, ...items])
      setCursor(nextCursor)
    })}>{t('webhooks.moreForms')}</Button>}
  </div>
}

function SigningKey({ secret, close, activate, canActivate, busy }: {
  readonly secret: string
  readonly close: () => void
  readonly activate: () => void
  readonly canActivate: boolean
  readonly busy: boolean
}) {
  const { t } = useMessages()
  const input = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState(false)
  async function copyKey() {
    try { await navigator.clipboard.writeText(secret); setCopied(true) } catch {
      input.current?.focus()
      input.current?.select()
    }
  }
  return <Card className="grid min-w-0 gap-3">
    <h2 className="m-0 text-lg font-semibold">{t('webhooks.signingKey')}</h2>
    <Field label={t('webhooks.secret')} description={t('webhooks.secretHint')}>
      {control => <Input {...control} ref={input} value={secret} readOnly dir="ltr" autoComplete="off" className="font-mono" />}
    </Field>
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={() => void copyKey()}>{t('webhooks.copy')}</Button>
      {canActivate && <Button disabled={busy} onClick={activate}>{t('webhooks.activate')}</Button>}
      <Button variant="ghost" disabled={busy} onClick={close}>{t('webhooks.done')}</Button>
    </div>
    {copied && <span role="status" className="text-sm text-(--wf-color-success)">{t('webhooks.copied')}</span>}
  </Card>
}

export function WebhookEditor({ initial, back, onCreated }: {
  readonly initial?: Revision<WebhookSettings>
  readonly back: () => void
  readonly onCreated: (id: string) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const [record, setRecord] = useState(initial)
  const [draft, setDraft] = useState(() => draftFrom(initial?.value))
  const [secret, setSecret] = useState<string>()
  const [saved, setSaved] = useState(false)
  const creation = useRef<{ input: string; key: string }>(null)
  const { busy, error, run } = useAction()
  const name = draft.name.trim()
  const url = endpoint(draft.url.trim())
  const archived = record?.value.status === 'archived'
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const formIds = draft.formIds
  const original = draftFrom(record?.value)
  const input = { name, url: url ?? draft.url, events: [...draft.events].sort(), formIds: formIds === null ? null : [...formIds].sort() }
  const dirty = JSON.stringify(input) !== JSON.stringify(original)
  const enabled = !busy && !stale && !archived && dirty && Boolean(name && url && input.events.length && (formIds === null || formIds.length))

  function change(input: Partial<WebhookInput>) {
    setDraft(current => ({ ...current, ...input }))
    setSaved(false)
  }

  function load(updated: Revision<WebhookSettings>) {
    setRecord(updated)
    setDraft(draftFrom(updated.value))
  }

  function move(status: 'active' | 'paused') {
    if (!record || stale || busy) return
    void run(async () => {
      load(await client.updateWebhook(record.value.id, { status }, record.etag))
      setSaved(true)
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!enabled) return
    void run(async () => {
      if (record) {
        load(await client.updateWebhook(record.value.id, input, record.etag))
        setSaved(true)
        return
      }
      const fingerprint = JSON.stringify(input)
      const attempt = creation.current?.input === fingerprint ? creation.current : { input: fingerprint, key: crypto.randomUUID() }
      creation.current = attempt
      const result = await client.createWebhook(input, attempt.key)
      load({ value: result.value.webhook, etag: result.etag })
      setSecret(result.value.secret)
    })
  }

  return <>
    <div className="flex w-full flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <PageHeading>{record?.value.name ?? t('webhooks.create')}</PageHeading>
        {record && <WebhookStatus status={record.value.status} />}
      </div>
      <Button variant="secondary" disabled={busy} onClick={back}>{t('webhooks.back')}</Button>
    </div>
    <div className={`grid w-full min-w-0 items-start gap-4 ${record ? 'xl:grid-cols-[minmax(0,1.65fr)_minmax(16rem,1fr)]' : 'max-w-3xl'}`}>
      <Card className="min-w-0">
        <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={submit}>
          {record && <Field label={t('webhooks.id')}>
            {control => <Input {...control} value={record.value.id} readOnly dir="ltr" className="font-mono" />}
          </Field>}
          <fieldset disabled={busy || archived} className="m-0 grid min-w-0 gap-4 border-0 p-0">
            <Field label={t('webhooks.name')} required>{control => <Input {...control} maxLength={120} value={draft.name}
              onChange={event => change({ name: event.currentTarget.value })} />}</Field>
            <Field label={t('webhooks.url')} required error={draft.url && !url ? t('webhooks.invalidUrl') : undefined}>
              {control => <Input {...control} maxLength={2048} value={draft.url} inputMode="url" dir="ltr"
                placeholder="https://example.com/events" onChange={event => change({ url: event.currentTarget.value })} />}
            </Field>
            <section aria-label={t('webhooks.events')} className="grid min-w-0 gap-2">
              <h2 className="m-0 text-sm font-semibold">{t('webhooks.events')}</h2>
              <CheckboxGroup value={draft.events} aria-label={t('webhooks.events')} columns={2}
                options={webhookEventTypes.map(value => ({ value, label: t(eventLabels[value]), disabled: busy || archived }))}
                onValueChange={values => change({ events: webhookEventTypes.filter(event => values.includes(event)) })} />
            </section>
            <section aria-label={t('webhooks.formScope')} className="grid min-w-0 gap-2">
              <h2 className="m-0 text-sm font-semibold">{t('webhooks.formScope')}</h2>
              <RadioGroup value={formIds === null ? 'all' : 'selected'} aria-label={t('webhooks.formScope')} disabled={busy || archived}
                options={[{ value: 'all', label: t('webhooks.allForms') }, { value: 'selected', label: t('webhooks.someForms') }]}
                onValueChange={value => change({ formIds: value === 'all' ? null : [] })} columns={2} orientation="horizontal" />
              {formIds && <FormOptions selected={formIds} onChange={value => change({ formIds: value })} disabled={busy || archived} />}
            </section>
          </fieldset>
          <RequestError error={error} />
          {saved && <p role="status" className="m-0 text-sm text-(--wf-color-success)">{t('webhooks.saved')}</p>}
          {stale && record ? <Button variant="secondary" type="button" className="justify-self-start" disabled={busy}
            onClick={() => void run(async () => load(await client.webhook(record.value.id)))}>{t('settings.reload')}</Button>
            : !archived && <Button type="submit" className="justify-self-start" disabled={!enabled}>{t(record ? 'settings.save' : 'webhooks.create')}</Button>}
        </form>
      </Card>
      <div className="grid min-w-0 content-start gap-4">
        {record && secret && <SigningKey secret={secret} busy={busy} canActivate={record.value.status !== 'active'} activate={() => move('active')}
          close={() => {
            setSecret(undefined)
            onCreated(record.value.id)
          }} />}
        {record && !secret && <Card className="grid min-w-0 gap-3">
          <h2 className="m-0 text-lg font-semibold">{t('webhooks.delivery')}</h2>
          <p className="m-0 text-sm text-(--wf-color-muted)">{t(record.value.status === 'disabled' ? 'webhooks.disabledHint' : 'webhooks.deliveryHint')}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || stale} onClick={() => move(record.value.status === 'active' || archived ? 'paused' : 'active')}>
              {t(archived ? 'webhooks.restore' : record.value.status === 'active' ? 'webhooks.pause' : 'webhooks.activate')}
            </Button>
            {!archived && <Button variant="ghost" disabled={busy || stale} onClick={() => void run(async () => {
              await client.archiveWebhook(record.value.id, record.etag)
              back()
            })}>{t('settings.archive')}</Button>}
          </div>
          <Link className="justify-self-start text-sm font-semibold" href={webhookHistoryPath(record.value.id)}>{t('webhooks.history')}</Link>
        </Card>}
      </div>
    </div>
  </>
}
