import { formSettingsSchema, nodesInScope } from '@wrongform/builder-core'
import type { FieldNode, FormSchema, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, Checkbox, CloseIcon, Combobox, Dialog, Field, IconButton, Input, MailIcon, Select, Switch } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import { useEffect, useId, useRef, useState } from 'react'

type Settings = NonNullable<FormSchema['settings']['notifications']>
type Recipient = NonNullable<Settings['team']>['recipients'][number]
type Translator = FormViewProps['t']
const storedAddress = '-stored-address-'
const receiptDefaults: NonNullable<Settings['respondentReceipt']> = { enabled: false, includeAnswers: false, includePdf: false }
const teamDefaults: NonNullable<Settings['team']> = { recipients: [], includeAnswers: false }
const fieldset = 'm-0 grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border)/55 p-3'
const note = 'm-0 text-sm text-(--wf-color-muted)'

export type NotificationDirectoryLoader = (signal: AbortSignal) => Promise<{
  readonly members: readonly ChoiceOption[]
  readonly roles: readonly ChoiceOption[]
}>

interface NotificationSettingsProps {
  readonly schema: FormSchema
  readonly locale: string
  readonly label: (field: FieldNode) => string
  readonly t: Translator
  readonly loadDirectory?: NotificationDirectoryLoader
  readonly save: (previous: Settings | undefined, next: Settings) => boolean
}

function recipientKey(recipient: Recipient): string {
  if ('email' in recipient) return 'email/' + recipient.email.toLowerCase()
  if ('userId' in recipient) return 'user/' + recipient.userId
  return 'role/' + recipient.roleKey
}

function sameSettings(a: Settings | undefined, b: Settings | undefined): boolean {
  const first = a?.respondentReceipt
  const second = b?.respondentReceipt
  const recipients = a?.team?.recipients
  const otherRecipients = b?.team?.recipients
  return first?.enabled === second?.enabled && first?.emailKey === second?.emailKey &&
    first?.includeAnswers === second?.includeAnswers && first?.includePdf === second?.includePdf &&
    a?.team?.includeAnswers === b?.team?.includeAnswers && recipients?.length === otherRecipients?.length &&
    (recipients?.every((recipient, index) => {
      const other = otherRecipients?.[index]
      return other !== undefined && recipientKey(recipient) === recipientKey(other)
    }) ?? true)
}

function emailFields(schema: FormSchema) {
  return [...nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))]
    .filter((node): node is FieldNode => node.kind === 'field' && node.type === 'core-fields/email')
}

function validEmailSource(fields: readonly FieldNode[], receipt: Settings['respondentReceipt']) {
  return !receipt?.enabled || receipt.emailKey === undefined || fields.some(field => field.key === receipt.emailKey)
}

export function notificationSettingsOperations(schema: FormSchema, previous: Settings | undefined, next: Settings): readonly Op[] | undefined {
  const current = schema.settings.notifications
  if (!sameSettings(current, previous) || !validEmailSource(emailFields(schema), next.respondentReceipt)) return undefined
  if (sameSettings(current, next)) return []
  const parsed = formSettingsSchema.safeParse({ ...schema.settings, notifications: next })
  return parsed.success ? [{ kind: 'form.set', path: ['settings', 'notifications'], value: next }] : undefined
}

function directoryChoice(value: string, label: string, kind: 'role' | 'member', t: Translator) {
  const recipient: Recipient = kind === 'role' ? { roleKey: value } : { userId: value }
  return { recipient, label: t('builder.notificationChoice.' + kind, { recipient: label }), value: recipientKey(recipient) }
}

function useDirectory(load: NotificationDirectoryLoader | undefined) {
  const [result, setResult] = useState<{
    readonly source: NotificationDirectoryLoader
    readonly directory: Awaited<ReturnType<NotificationDirectoryLoader>> | 'failed'
  }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    void load(controller.signal).then(result => {
      if (!controller.signal.aborted) setResult({ source: load, directory: result })
    }, () => {
      if (!controller.signal.aborted) setResult({ source: load, directory: 'failed' })
    })
    return () => controller.abort()
  }, [load, attempt])
  return { directory: result?.source === load ? result?.directory : undefined,
    retry: () => { setResult(undefined); setAttempt(value => value + 1) } }
}

function SettingsForm({ schema, locale, label, t, loadDirectory, save, close }: NotificationSettingsProps & { readonly close: () => void }) {
  const [original, setOriginal] = useState(() => schema.settings.notifications)
  const [receipt, setReceipt] = useState(() => original?.respondentReceipt ?? receiptDefaults)
  const [team, setTeam] = useState(() => original?.team ?? teamDefaults)
  const [address, setAddress] = useState('')
  const [addressError, setAddressError] = useState<'Invalid' | 'Duplicate'>()
  const [stale, setStale] = useState(false)
  const addressInput = useRef<HTMLInputElement>(null)
  const receiptSwitch = useId()
  const receiptAnswers = useId()
  const receiptPdf = useId()
  const receiptPdfPrivacy = useId()
  const teamAnswers = useId()
  const { directory, retry } = useDirectory(loadDirectory)
  const choices = !directory || directory === 'failed' ? [] : [
    ...directory.members.map(item => directoryChoice(item.value, item.label, 'member', t)),
    ...directory.roles.map(item => directoryChoice(item.value, item.label, 'role', t)),
  ]
  const byKey = new Map(choices.map(choice => [choice.value, choice]))
  const selected = new Set(team.recipients.map(recipientKey))
  const fields = emailFields(schema)
  const invalidSource = !validEmailSource(fields, receipt)
  const next = {
    ...((original?.respondentReceipt || receipt.enabled) && { respondentReceipt: receipt }),
    ...((original?.team || team.recipients.length > 0) && { team }),
  }
  const conflict = stale || !sameSettings(original, schema.settings.notifications)
  const canSave = !conflict && !invalidSource && !address.trim() && !sameSettings(original, next)

  function addAddress() {
    const email = address.trim()
    if (!email) return
    const recipient = { email }
    if (!formSettingsSchema.safeParse({ ...schema.settings, notifications: { team: { ...teamDefaults, recipients: [recipient] } } }).success) {
      setAddressError('Invalid')
    } else if (selected.has(recipientKey(recipient))) {
      setAddressError('Duplicate')
    } else {
      setTeam({ ...team, recipients: [...team.recipients, recipient] })
      setAddress('')
      setAddressError(undefined)
    }
    addressInput.current?.focus()
  }

  function reload() {
    const latest = schema.settings.notifications
    setOriginal(latest)
    setReceipt(latest?.respondentReceipt ?? receiptDefaults)
    setTeam(latest?.team ?? teamDefaults)
    setAddress('')
    setAddressError(undefined)
    setStale(false)
  }

  function recipientLabel(recipient: Recipient) {
    if ('email' in recipient) return recipient.email
    return byKey.get(recipientKey(recipient))?.label ?? t('builder.notificationChoice.' + ('roleKey' in recipient ? 'role' : 'member'),
      { recipient: 'roleKey' in recipient ? recipient.roleKey : recipient.userId })
  }

  return <form className="grid min-w-0 gap-4" onSubmit={event => {
    event.preventDefault()
    if (!canSave) return
    if (save(original, next)) close()
    else setStale(true)
  }}>
    <fieldset className={fieldset}>
      <legend className="px-1 text-sm font-semibold">{t('builder.notificationReceipt')}</legend>
      <label htmlFor={receiptSwitch} className="flex items-center gap-2 text-sm">
        <Switch id={receiptSwitch} checked={receipt.enabled} onCheckedChange={enabled => { setReceipt({ ...receipt, enabled }) }} />
        {t('builder.notificationReceiptSwitch')}
      </label>
      {receipt.enabled && <>
        <Field label={t('builder.notificationEmailSource')} error={invalidSource ? t('builder.notificationEmailMissing') : undefined}>
          {control => <Select triggerProps={control}
            value={invalidSource ? '' : receipt.emailKey ?? storedAddress} placeholder={t('builder.notificationChooseEmail')}
            options={[{ value: storedAddress, label: t('builder.notificationStoredEmail') },
              ...fields.map(field => ({ value: field.key, label: label(field) }))]}
            onValueChange={emailKey => { setReceipt({ ...receipt, emailKey: emailKey === storedAddress ? undefined : emailKey }) }} />}
        </Field>
        <label htmlFor={receiptAnswers} className="flex items-center gap-2 text-sm">
          <Checkbox id={receiptAnswers} checked={receipt.includeAnswers} onCheckedChange={checked => {
            setReceipt({ ...receipt, includeAnswers: checked === true })
          }} />
          {t('builder.notificationReceiptAnswers')}
        </label>
        <p className={note}>{t('builder.notificationReceiptPrivacy')}</p>
        <div className="grid gap-1">
          <label htmlFor={receiptPdf} className="flex items-center gap-2 text-sm">
            <Checkbox id={receiptPdf} checked={receipt.includePdf} aria-describedby={receiptPdfPrivacy} onCheckedChange={checked => {
              setReceipt({ ...receipt, includePdf: checked === true })
            }} />
            {t('builder.notificationReceiptPdf')}
          </label>
          <p id={receiptPdfPrivacy} className={note}>{t('builder.notificationReceiptPdfPrivacy')}</p>
        </div>
      </>}
    </fieldset>
    <fieldset className={fieldset}>
      <legend className="px-1 text-sm font-semibold">{t('builder.notificationTeam')}</legend>
      {team.recipients.length ? <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={t('builder.notificationRecipients')}>
        {team.recipients.map((recipient, index) => {
          const caption = recipientLabel(recipient)
          return <li key={recipientKey(recipient) + '/' + index} className="flex min-w-0 max-w-full items-center gap-1 rounded-lg bg-(--wf-color-background) ps-2.5 text-sm">
            <span className="min-w-0 break-all">{caption}</span>
            <IconButton label={t('builder.notificationRemove', { recipient: caption })} onClick={() => {
              setTeam({ ...team, recipients: team.recipients.filter((_, position) => position !== index) })
              addressInput.current?.focus()
            }}><CloseIcon width={14} height={14} /></IconButton>
          </li>
        })}
      </ul> : <p className={note}>{t('builder.notificationRecipientsEmpty')}</p>}
      {loadDirectory && (directory === 'failed' ? <div className="flex flex-wrap items-center gap-2">
        <p role="status" className={note}>{t('builder.notificationDirectoryFailed')}</p>
        <Button variant="ghost" onClick={retry}>{t('app.retry')}</Button>
      </div> : <Field label={t('builder.notificationDirectory')}>{control => <Combobox {...control} locale={locale}
        disabled={!directory} placeholder={!directory ? t('app.loading') : t('builder.notificationFindRecipient')}
        listLabel={t('builder.notificationDirectory')} emptyMessage={t('builder.notificationNoMatch')}
        value="" options={choices.filter(choice => !selected.has(choice.value))} onValueChange={value => {
          const choice = byKey.get(value)
          if (choice) setTeam({ ...team, recipients: [...team.recipients, choice.recipient] })
        }} />}</Field>)}
      <Field label={t('builder.notificationAddress')} error={addressError ? t('builder.notificationAddress' + addressError) : undefined}>
        {control => <div className="flex min-w-0 items-center gap-2">
          <Input {...control} ref={addressInput} className="min-w-0 flex-1" inputMode="email" autoComplete="off"
            value={address} onChange={event => { setAddress(event.currentTarget.value); setAddressError(undefined) }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || !address.trim()) return
              event.preventDefault()
              addAddress()
            }} />
          <Button variant="secondary" disabled={!address.trim()} onClick={addAddress}>
            <AddIcon width={16} height={16} />{t('builder.notificationAdd')}
          </Button>
        </div>}
      </Field>
      <label htmlFor={teamAnswers} className="flex items-center gap-2 text-sm">
        <Checkbox id={teamAnswers} checked={team.includeAnswers} disabled={!team.recipients.some(recipient => !('email' in recipient))}
          onCheckedChange={checked => { setTeam({ ...team, includeAnswers: checked === true }) }} />
        {t('builder.notificationTeamAnswers')}
      </label>
      <p className={note}>{t('builder.notificationTeamPrivacy')}</p>
    </fieldset>
    {conflict && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('builder.notificationChanged')}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
      {conflict ? <Button onClick={reload}>{t('builder.responseReload')}</Button> :
        <Button type="submit" disabled={!canSave}>{t('builder.notificationSave')}</Button>}
    </div>
  </form>
}

export function NotificationSettings(props: NotificationSettingsProps) {
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary"><MailIcon width={17} height={17} />{props.t('builder.notifications')}</Button></Dialog.Trigger>
    <Dialog.Content className="grid gap-4" portalContainer={document.body}>
      <header className="grid gap-1">
        <Dialog.Title>{props.t('builder.notifications')}</Dialog.Title>
        <Dialog.Description>{props.t('builder.notificationPublish')}</Dialog.Description>
      </header>
      <SettingsForm {...props} close={() => { setOpen(false) }} />
    </Dialog.Content>
  </Dialog.Root>
}
