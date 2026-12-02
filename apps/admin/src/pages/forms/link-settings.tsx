import { WrongformApiError } from '@wrongform/sdk'
import type { CreateFormLink, FormLink } from '@wrongform/sdk'
import { AlertDialog, Button, Dialog, Field, Input, Select } from '@wrongform/ui'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useCreationKey } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { LinkAddress } from './link-address.js'

type TokenKind = CreateFormLink['kind']
const tokenKinds = ['single_use', 'personal', 'expiring'] as const
export const linkKindMessage = {
  public: 'share.public', single_use: 'share.singleUse', personal: 'share.personal', expiring: 'share.expiring',
} as const

interface LinkActionProps {
  readonly formId: string
  readonly onChange: (link: FormLink) => void
  readonly refresh: () => void
}

function localDateTime(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
}

function utcDateTime(input: FormData, key: 'opensAt' | 'closesAt', current: string | null): string | null {
  const local = String(input.get(key) ?? '')
  if (local === localDateTime(current)) return current
  return local ? new Date(local).toISOString() : null
}

function isStale(error: unknown) {
  return error instanceof WrongformApiError && (error.code === 'conflict.stale' || error.code === 'conflict.link_revoked')
}

export function LinkSettings({ current, ...actions }: LinkActionProps & { readonly current?: FormLink }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const label = t(current ? 'share.settings' : 'share.new')
  return <Dialog.Root open={open} onOpenChange={next => { if (next) setOpen(true) }}>
    <Dialog.Trigger asChild><Button variant="secondary">{label}</Button></Dialog.Trigger>
    {open && <LinkSettingsContent {...actions} {...(current && { current })} close={() => setOpen(false)} />}
  </Dialog.Root>
}

function LinkSettingsContent({ formId, current, onChange, refresh, close }: LinkActionProps & {
  readonly current?: FormLink
  readonly close: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const creationKey = useCreationKey()
  const { busy, error, run } = useAction()
  const [kind, setKind] = useState<TokenKind>('single_use')
  const [issued, setIssued] = useState<{ readonly url: string | null } | null>(null)
  const [invalidWindow, setInvalidWindow] = useState(false)
  const linkKind = current?.kind ?? kind
  const stale = isStale(error)
  const title = t(current ? 'share.settings' : 'share.new')
  const selectOptions = tokenKinds.map(value => ({ value, label: t(linkKindMessage[value]) }))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = new FormData(event.currentTarget)
    const opensAt = utcDateTime(input, 'opensAt', current?.opensAt ?? null)
    const closesAt = utcDateTime(input, 'closesAt', current?.closesAt ?? null)
    if (opensAt && closesAt && Date.parse(opensAt) >= Date.parse(closesAt)) {
      setInvalidWindow(true)
      return
    }
    const limit = String(input.get('maxSubmissions') ?? '')
    const settings = { opensAt, closesAt, ...(linkKind !== 'single_use' && { maxSubmissions: limit ? Number(limit) : null }) }
    setInvalidWindow(false)
    void run(async () => {
      if (current) {
        onChange(await client.updateFormLink(formId, current.id, settings, current.etag))
        close()
        return
      }
      const email = String(input.get('email') ?? '').trim()
      const name = String(input.get('name') ?? '').trim()
      const body: CreateFormLink = kind === 'personal' ? { ...settings, kind, recipient: { email, ...(name && { name }) } } : { ...settings, kind }
      const result = await client.createFormLink(formId, body, creationKey(body))
      onChange(result.link)
      setIssued({ url: result.url })
    })
  }

  return <Dialog.Content portalContainer={document.body} className="gap-5" aria-busy={busy}
    onEscapeKeyDown={event => { if (busy) event.preventDefault(); else close() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault(); else close() }}>
    <header className="grid gap-1">
      <Dialog.Title>{title}</Dialog.Title>
      <Dialog.Description>{t(issued ? 'share.keepLink' : current ? 'share.settingsHint' : 'share.newHint')}</Dialog.Description>
    </header>
    {issued ? <div className="grid gap-5">
      {issued.url ? <LinkAddress url={issued.url} selectOnMount /> : <p className="m-0 text-sm" role="status">{t('share.addressUnavailable')}</p>}
      <Button className="justify-self-end" onClick={close}>{t('share.done')}</Button>
    </div> : <form className="grid gap-4" onSubmit={submit}>
      {!current && <Field label={t('share.kind')}>{control => <Select triggerProps={control} value={kind} options={selectOptions}
        onValueChange={value => {
          const selected = tokenKinds.find(option => option === value)
          if (selected) setKind(selected)
        }} />}</Field>}
      {!current && kind === 'personal' && <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field label={t('share.email')} required>{control => <Input {...control} name="email" type="email" autoComplete="email" maxLength={254} />}</Field>
        <Field label={t('share.name')}>{control => <Input {...control} name="name" autoComplete="name" maxLength={200} />}</Field>
      </div>}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field label={t('share.opensAt')}>{control => <Input {...control} name="opensAt" type="datetime-local" step="1"
          className="min-w-0 w-full" defaultValue={localDateTime(current?.opensAt)} />}</Field>
        <Field label={t('share.closesAt')} required={linkKind === 'expiring'}>{control => <Input {...control} name="closesAt"
          type="datetime-local" step="1" className="min-w-0 w-full" defaultValue={localDateTime(current?.closesAt)} />}</Field>
      </div>
      <p className="m-0 text-xs text-(--wf-color-muted)">{t('share.timezone', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })}</p>
      {linkKind === 'single_use' ? <p className="m-0 text-sm">{t('share.singleUseHint')}</p> : <Field label={t('share.limit')}
        description={t('share.limitHint')}>{control => <Input {...control} name="maxSubmissions" type="number" step={1}
          min={Math.max(current?.usedCount ?? 0, 1)} max={2_147_483_647} defaultValue={current?.maxSubmissions ?? ''} />}</Field>}
      {invalidWindow && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('share.invalidWindow')}</p>}
      {stale ? <p role="alert" className="m-0 text-sm">{t('share.stale')}</p> : <RequestError error={error} />}
      <footer className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={close}>{t('settings.cancel')}</Button>
        {stale ? <Button onClick={refresh}>{t('app.retry')}</Button> : <Button type="submit"
          disabled={busy}>{t(current ? 'settings.save' : 'share.create')}</Button>}
      </footer>
    </form>}
  </Dialog.Content>
}

export function RevokeLink({ formId, current, onChange, refresh }: LinkActionProps & { readonly current: FormLink }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [open, setOpen] = useState(false)
  const stale = isStale(error)
  return <AlertDialog.Root open={open} onOpenChange={next => { if (!busy) setOpen(next) }}>
    <AlertDialog.Trigger asChild><Button variant="ghost">{t('share.revoke')}</Button></AlertDialog.Trigger>
    {open && <AlertDialog.Content portalContainer={document.body} aria-busy={busy} onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
      <AlertDialog.Title>{t('share.revokeTitle')}</AlertDialog.Title>
      <AlertDialog.Description>{t('share.revokeHint')}</AlertDialog.Description>
      {stale ? <p role="alert" className="m-0 text-sm">{t('share.stale')}</p> : <RequestError error={error} />}
      <footer className="flex flex-wrap justify-end gap-2">
        <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
        {stale ? <Button onClick={refresh}>{t('app.retry')}</Button> : <AlertDialog.Action asChild>
          <Button variant="danger" disabled={busy} onClick={event => {
            event.preventDefault()
            void run(async () => {
              onChange(await client.revokeFormLink(formId, current.id, current.etag))
              setOpen(false)
            })
          }}>{t('share.revoke')}</Button>
        </AlertDialog.Action>}
      </footer>
    </AlertDialog.Content>}
  </AlertDialog.Root>
}
