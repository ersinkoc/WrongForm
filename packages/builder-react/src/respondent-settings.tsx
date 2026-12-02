import { formSettingsSchema, nodesInScope } from '@wrongform/builder-core'
import type { FormSchema, Node, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Checkbox, Dialog, Field, Input, Select, Switch } from '@wrongform/ui'
import { useId, useState } from 'react'

type Settings = FormSchema['settings']
type Channel = 'email' | 'phone'
type Configuration = Settings['verification']
const channels = ['email', 'phone'] as const
const none = 'no-verification'

interface ResponseOptions {
  readonly saveAndResume: Settings['saveAndResume']
  readonly verification: Configuration
}

interface ResponseSettingsProps {
  readonly schema: FormSchema
  readonly label: (node: Node) => string
  readonly t: FormViewProps['t']
  readonly save: (previous: ResponseOptions, next: ResponseOptions) => boolean
}

function responseOptions({ settings }: FormSchema): ResponseOptions {
  return { saveAndResume: settings.saveAndResume, verification: settings.verification }
}

function sameResume(first: ResponseOptions['saveAndResume'], second: ResponseOptions['saveAndResume']): boolean {
  return first.enabled === second.enabled && first.emailLink === second.emailLink && first.ttlDays === second.ttlDays
}

function sameVerification(first: Configuration, second: Configuration): boolean {
  return channels.every(channel => first?.[channel]?.nodeKey === second?.[channel]?.nodeKey &&
    first?.[channel]?.requiredBeforeSubmit === second?.[channel]?.requiredBeforeSubmit)
}

function sameOptions(first: ResponseOptions, second: ResponseOptions): boolean {
  return sameResume(first.saveAndResume, second.saveAndResume) && sameVerification(first.verification, second.verification)
}

function contactFields(schema: FormSchema, channel: Channel, previous: string | undefined) {
  return [...nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))]
    .flatMap(node => node.kind === 'field' && node.logic?.value === undefined &&
      (node.type === 'core-fields/' + channel || node.key === previous) ? [node] : [])
}

export function respondentSettingsOperations(schema: FormSchema, previous: ResponseOptions, next: ResponseOptions): readonly Op[] | undefined {
  const current = responseOptions(schema)
  if (!sameOptions(current, previous)) return undefined
  for (const channel of channels) {
    const field = next.verification?.[channel]?.nodeKey
    if (field && !contactFields(schema, channel, previous.verification?.[channel]?.nodeKey).some(node => node.key === field)) return undefined
  }
  const ops: Op[] = []
  if (!sameResume(current.saveAndResume, next.saveAndResume)) {
    ops.push({ kind: 'form.set', path: ['settings', 'saveAndResume'], value: { ...next.saveAndResume } })
  }
  if (!sameVerification(current.verification, next.verification)) {
    ops.push(next.verification ? { kind: 'form.set', path: ['settings', 'verification'], value: { ...next.verification } } :
      { kind: 'form.unset', path: ['settings', 'verification'] })
  }
  return ops
}

function VerificationChannelSettings({ channel, config, fields, label, t, change }: {
  readonly channel: Channel
  readonly config: NonNullable<Configuration>[Channel]
  readonly fields: ReturnType<typeof contactFields>
  readonly label: ResponseSettingsProps['label']
  readonly t: ResponseSettingsProps['t']
  readonly change: (next: NonNullable<Configuration>[Channel]) => void
}) {
  const requiredId = useId()
  const options = [{ value: none, label: t('builder.responseNoVerification') }, ...fields.map(node => ({ value: node.key, label: label(node) }))]
  return <div className="grid gap-2">
    <Field label={t('builder.responseField.' + channel)}>{control =>
      <Select triggerProps={control} value={config?.nodeKey ?? none} options={options} onValueChange={nodeKey => {
        change(nodeKey === none ? undefined : { nodeKey, requiredBeforeSubmit: config?.requiredBeforeSubmit ?? false })
      }} />
    }</Field>
    {config && <label htmlFor={requiredId} className="flex items-center gap-2 text-sm">
      <Checkbox id={requiredId} checked={config.requiredBeforeSubmit}
        onCheckedChange={checked => { change({ ...config, requiredBeforeSubmit: checked === true }) }} />
      {t('builder.responseRequired.' + channel)}
    </label>}
  </div>
}

function SettingsForm({ schema, label, t, save, close }: ResponseSettingsProps & { readonly close: () => void }) {
  const enabledId = useId()
  const emailId = useId()
  const [original, setOriginal] = useState(() => responseOptions(schema))
  const [resume, setResume] = useState(original.saveAndResume)
  const [days, setDays] = useState(String(original.saveAndResume.ttlDays))
  const [verification, setVerification] = useState<Configuration>(original.verification)
  const [stale, setStale] = useState(false)
  const conflict = stale || !sameOptions(original, responseOptions(schema))
  const parsedResume = formSettingsSchema.shape.saveAndResume.safeParse({ ...resume, ttlDays: Number(days) })
  const next = parsedResume.success ? { saveAndResume: parsedResume.data, verification } : undefined
  const canSave = Boolean(next && !conflict && !sameOptions(original, next))

  function change(channel: Channel, config: NonNullable<Configuration>[Channel]) {
    const settings = { ...verification }
    if (config) settings[channel] = config
    else delete settings[channel]
    setVerification(settings.email || settings.phone ? settings : undefined)
  }

  function reload() {
    const latest = responseOptions(schema)
    setOriginal(latest)
    setResume(latest.saveAndResume)
    setDays(String(latest.saveAndResume.ttlDays))
    setVerification(latest.verification)
    setStale(false)
  }

  return <form className="grid min-w-0 gap-4" onSubmit={event => {
    event.preventDefault()
    if (!next || !canSave) return
    if (save(original, next)) close()
    else setStale(true)
  }}>
    <fieldset className="m-0 grid min-w-0 gap-3 rounded-lg border border-(--wf-color-border) px-3 py-3">
      <legend className="px-1 text-sm font-medium">{t('builder.responseDraftHeading')}</legend>
      <label htmlFor={enabledId} className="flex items-center gap-2 text-sm">
        <Switch id={enabledId} checked={resume.enabled} onCheckedChange={enabled => { setResume({ ...resume, enabled }) }} />
        {t('builder.responseSaveProgress')}
      </label>
      {resume.enabled && <>
        <Field label={t('builder.responseResumeDays')} required>{control =>
          <Input {...control} type="number" min={1} step={1} value={days} required onChange={event => { setDays(event.currentTarget.value) }} />
        }</Field>
        <label htmlFor={emailId} className="flex items-center gap-2 text-sm">
          <Checkbox id={emailId} checked={resume.emailLink} onCheckedChange={checked => { setResume({ ...resume, emailLink: checked === true }) }} />
          {t('builder.responseResumeEmail')}
        </label>
      </>}
    </fieldset>
    <fieldset className="m-0 grid min-w-0 gap-3 rounded-lg border border-(--wf-color-border) px-3 py-3 sm:grid-cols-2">
      <legend className="px-1 text-sm font-medium">{t('builder.responseVerificationHeading')}</legend>
      {channels.map(channel => <VerificationChannelSettings key={channel} channel={channel} config={verification?.[channel]}
        fields={contactFields(schema, channel, original.verification?.[channel]?.nodeKey)} label={label} t={t}
        change={config => { change(channel, config) }} />)}
    </fieldset>
    {conflict && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('builder.responseSettingsChanged')}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button variant="secondary">{t('settings.cancel')}</Button></Dialog.Close>
      {conflict ? <Button onClick={event => { event.preventDefault(); reload() }}>{t('builder.responseReload')}</Button> :
        <Button type="submit" disabled={!canSave}>{t('builder.responseSave')}</Button>}
    </div>
  </form>
}

export function RespondentSettings(props: ResponseSettingsProps) {
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant="secondary">{props.t('builder.responseSettings')}</Button></Dialog.Trigger>
    <Dialog.Content className="grid gap-4" portalContainer={document.body}>
      <header className="grid gap-1">
        <Dialog.Title>{props.t('builder.responseSettings')}</Dialog.Title>
        <Dialog.Description>{props.t('builder.responseSettingsDescription')}</Dialog.Description>
      </header>
      <SettingsForm {...props} close={() => { setOpen(false) }} />
    </Dialog.Content>
  </Dialog.Root>
}
