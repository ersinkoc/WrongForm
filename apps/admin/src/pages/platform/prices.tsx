import { modelPriceInputSchema, WrongformApiError } from '@wrongform/sdk'
import type { ModelPrice, ModelPrices, Revision } from '@wrongform/sdk'
import { Button, Card, Dialog, Field, Input, Table } from '@wrongform/ui'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import styles from '../../app.module.css'

function toMicros(value: FormDataEntryValue | null): string | undefined {
  if (typeof value !== 'string') return
  const match = /^(\d{1,6})(?:[.,](\d{1,6}))?$/u.exec(value.trim())
  if (!match?.[1]) return
  return (BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'))).toString()
}

function rateInput(value: string | undefined, separator: string) {
  if (value === undefined) return ''
  const digits = value.padStart(7, '0')
  const fraction = digits.slice(-6).replace(/0+$/u, '')
  return fraction ? digits.slice(0, -6) + separator + fraction : digits.slice(0, -6)
}

function currency(locale: string) {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })
}

interface PriceDialogProps {
  readonly price?: ModelPrice
  readonly catalog: Revision<ModelPrices>
  readonly refresh: (next: Revision<ModelPrices>) => void
  readonly saved: (next: Revision<ModelPrices>, model: string) => void
}

function PriceDialog({ price, catalog, refresh, saved }: PriceDialogProps) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button variant={price ? 'secondary' : 'primary'}
      {...(price && { 'aria-label': t('platformPricing.editModel', { model: price.model }) })}>
      {t(price ? 'settings.edit' : 'platformPricing.add')}
    </Button></Dialog.Trigger>
    {open && <PriceEditor {...(price && { price })} catalog={catalog} refresh={refresh} saved={(next, model) => {
      saved(next, model)
      setOpen(false)
    }} />}
  </Dialog.Root>
}

function PriceEditor({ price, catalog, refresh, saved }: PriceDialogProps) {
  const client = useApi()
  const { t, locale } = useMessages()
  const [etag, setTag] = useState(catalog.etag)
  const [invalid, setInvalid] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [submitted, setSubmitted] = useState<{ provider: string; model: string }>()
  const [review, setReview] = useState<ModelPrice | null>()
  const { busy, error, run } = useAction()
  const money = currency(locale)
  const separator = money.formatToParts(0.5).find(part => part.type === 'decimal')?.value ?? '.'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || conflict) return
    const values = new FormData(event.currentTarget)
    const result = modelPriceInputSchema.safeParse({
      provider: values.get('provider'), model: values.get('model'),
      inputMicrosPerMillion: toMicros(values.get('input')), outputMicrosPerMillion: toMicros(values.get('output')),
    })
    setInvalid(!result.success)
    if (!result.success) return
    setSubmitted(result.data)
    void run(async () => {
      try { saved(await client.updatePlatformModelPrice(result.data, etag), result.data.model) }
      catch (failure) {
        if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setConflict(true)
        throw failure
      }
    })
  }

  return <Dialog.Content className="grid gap-4" onPointerDownOutside={event => event.preventDefault()}
    onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
    <header className="grid gap-1">
      <Dialog.Title>{t(price ? 'platformPricing.editModel' : 'platformPricing.add', { model: price?.model ?? '' })}</Dialog.Title>
      <Dialog.Description>{t('platformPricing.unit')}</Dialog.Description>
    </header>
    <form className="grid min-w-0 gap-4" onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
        <Field label={t('platformPricing.provider')} required>{control =>
          <Input {...control} name="provider" defaultValue={price?.provider ?? 'ai-openai/chat'} readOnly={!!price} maxLength={180} />
        }</Field>
        <Field label={t('platformPricing.model')} required>{control =>
          <Input {...control} name="model" defaultValue={price?.model ?? ''} readOnly={!!price} maxLength={240} />
        }</Field>
        <Field label={t('platformPricing.input')} required>{control =>
          <Input {...control} name="input" inputMode="decimal" maxLength={13} defaultValue={rateInput(price?.inputMicrosPerMillion, separator)} />
        }</Field>
        <Field label={t('platformPricing.output')} required>{control =>
          <Input {...control} name="output" inputMode="decimal" maxLength={13} defaultValue={rateInput(price?.outputMicrosPerMillion, separator)} />
        }</Field>
      </fieldset>
      {invalid && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('platformPricing.invalid')}</p>}
      {conflict && <div className="grid justify-items-start gap-2">
        <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('platformPricing.stale')}</p>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(async () => {
          const latest = await client.platformModelPrices()
          setTag(latest.etag)
          setReview(latest.value.items.find(item => submitted && item.provider === submitted.provider && item.model === submitted.model) ?? null)
          setConflict(false)
          refresh(latest)
        })}>{t('platformPricing.reload')}</Button>
      </div>}
      {review !== undefined && !conflict && <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm">
        {review ? t('platformPricing.current', { input: money.format(Number(review.inputMicrosPerMillion) / 1e6),
          output: money.format(Number(review.outputMicrosPerMillion) / 1e6) }) : t('platformPricing.currentMissing')}
      </p>}
      {!(error instanceof WrongformApiError && error.code === 'conflict.stale') && <RequestError error={error} />}
      <footer className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button type="button" variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={busy || conflict}>{t('settings.save')}</Button>
      </footer>
    </form>
  </Dialog.Content>
}

function PriceCatalog({ initial }: { readonly initial: Revision<ModelPrices> }) {
  const { t, locale } = useMessages()
  const [catalog, refresh] = useState(initial)
  const [savedModel, setSavedModel] = useState('')
  const money = currency(locale)
  const saved = (next: Revision<ModelPrices>, model: string) => { refresh(next); setSavedModel(model) }
  const format = (micros: string) => money.format(Number(micros) / 1e6)
  return <>
    <div className={styles.pageHeading}>
      <div>
        <PageHeading>{t('navigation.platformPricing')}</PageHeading>
        <p className="m-0 text-sm text-(--wf-color-muted)">{t('platformPricing.unit')}</p>
      </div>
      <PriceDialog catalog={catalog} refresh={refresh} saved={saved} />
    </div>
    {savedModel && <p role="status" className="m-0 text-sm">{t('platformPricing.saved', { model: savedModel })}</p>}
    <Card className={styles.tablePanel}>
      <Table stack label={t('navigation.platformPricing')} rows={catalog.value.items} getRowKey={row => JSON.stringify([row.provider, row.model])}
        columns={[
          { id: 'model', header: t('platformPricing.model'), rowHeader: true, cell: row => <div className="grid gap-1">
            <span className="break-all font-semibold">{row.model}</span>
            <code className="text-xs text-(--wf-color-muted)">{row.provider}</code>
          </div> },
          { id: 'input', header: t('platformPricing.input'), cell: row => format(row.inputMicrosPerMillion) },
          { id: 'output', header: t('platformPricing.output'), cell: row => format(row.outputMicrosPerMillion) },
          { id: 'source', header: t('platformPricing.source'), cell: row => t(row.source === 'platform' ? 'platformPricing.platform' : 'platformPricing.reference') },
          { id: 'action', header: t('settings.action'), stack: 'end', cell: row => <PriceDialog price={row} catalog={catalog} refresh={refresh} saved={saved} /> },
        ]} />
    </Card>
  </>
}

export default function ModelPricing() {
  const { t } = useMessages()
  const client = useApi()
  const [result, retry] = useResource(client.platformModelPrices)
  if (result.kind === 'ready') return <PriceCatalog initial={result.value} />
  return <>
    <PageHeading>{t('navigation.platformPricing')}</PageHeading>
    {result.kind === 'loading' ? <p role="status">{t('app.loading')}</p>
      : <><RequestError error={result.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button></>}
  </>
}
