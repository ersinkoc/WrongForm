import { WrongformApiError } from '@wrongform/sdk'
import type { DomainDetail, DomainRecord, DomainVerificationMethod, Revision } from '@wrongform/sdk'
import { AlertDialog, Badge, Button, Card, Field, Input, Tabs } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { RequestError, useAction, useApi } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'

export function DomainStatus({ domain }: { readonly domain: DomainRecord }) {
  const { t } = useMessages()
  if (domain.archivedAt) return <Badge tone="neutral">{t('domains.archivedStatus')}</Badge>
  if (domain.verifiedAt) return <Badge tone="success">{t('domains.verified')}</Badge>
  return <Badge tone="neutral">{t('domains.pending')}</Badge>
}

function ProofField({ value, label }: { readonly value: string; readonly label: string }) {
  const { t } = useMessages()
  const input = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState<'copied' | 'selected'>()
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied('copied')
    } catch {
      input.current?.focus()
      input.current?.select()
      setCopied('selected')
    }
  }
  return <div className="grid min-w-0 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
    <Field label={label}>{control => <Input {...control} ref={input} value={value} readOnly dir="ltr"
      className="min-w-0 font-mono text-sm" />}</Field>
    <Button variant="secondary" className="justify-self-start" aria-label={t('domains.copyField', { label })}
      onClick={() => { void copy() }}>{t('domains.copy')}</Button>
    {copied && <span role="status" className="text-sm text-(--wf-color-muted) sm:col-span-2">{t(`domains.${copied}`)}</span>}
  </div>
}

function Verification({ domain, verify, busy }: {
  readonly domain: DomainDetail & { readonly proof: string }
  readonly verify: (method: DomainVerificationMethod) => void
  readonly busy: boolean
}) {
  const { t } = useMessages()
  return <Card className="grid min-w-0 gap-4">
    <h2 className="m-0 text-lg font-semibold">{t('domains.verifyOwnership')}</h2>
    <Tabs.Root defaultValue="dns" className="min-w-0">
      <Tabs.List aria-label={t('domains.verifyOwnership')} className="mb-4">
        <Tabs.Trigger value="dns">{t('domains.dns')}</Tabs.Trigger>
        <Tabs.Trigger value="http">{t('domains.http')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="dns">
        <div className="grid min-w-0 gap-4">
          <p className="m-0 text-sm text-(--wf-color-muted)">{t('domains.dnsInstructions')}</p>
          <ProofField label={t('domains.dnsName')} value={'_wrongform-verify.' + domain.hostname} />
          <ProofField label={t('domains.proof')} value={domain.proof} />
          <Button className="justify-self-start" disabled={busy} onClick={() => verify('dns')}>{t('domains.verifyDns')}</Button>
        </div>
      </Tabs.Content>
      <Tabs.Content value="http">
        <div className="grid min-w-0 gap-4">
          <p className="m-0 text-sm text-(--wf-color-muted)">{t('domains.httpInstructions')}</p>
          <ProofField label={t('domains.httpAddress')} value={`http://${domain.hostname}/.well-known/wrongform-verify/${domain.proof}`} />
          <ProofField label={t('domains.proof')} value={domain.proof} />
          <Button className="justify-self-start" disabled={busy} onClick={() => verify('http')}>{t('domains.verifyHttp')}</Button>
        </div>
      </Tabs.Content>
    </Tabs.Root>
  </Card>
}

function Archive({ hostname, busy, archive }: { readonly hostname: string; readonly busy: boolean; readonly archive: () => void }) {
  const { t } = useMessages()
  return <AlertDialog.Root>
    <AlertDialog.Trigger asChild><Button variant="ghost" disabled={busy}>{t('settings.archive')}</Button></AlertDialog.Trigger>
    <AlertDialog.Content className="grid gap-4">
      <header className="grid gap-2">
        <AlertDialog.Title>{t('domains.archiveTitle', { hostname })}</AlertDialog.Title>
        <AlertDialog.Description>{t('domains.archiveDescription')}</AlertDialog.Description>
      </header>
      <footer className="flex flex-wrap justify-end gap-2">
        <AlertDialog.Cancel asChild><Button variant="secondary">{t('settings.cancel')}</Button></AlertDialog.Cancel>
        <AlertDialog.Action asChild><Button variant="danger" onClick={archive}>{t('settings.archive')}</Button></AlertDialog.Action>
      </footer>
    </AlertDialog.Content>
  </AlertDialog.Root>
}

export function DomainRecordView({ initial, back }: { readonly initial: Revision<DomainDetail>; readonly back: () => void }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [record, setRecord] = useState(initial)
  const { value: domain, etag } = record
  const { id, hostname, proof, verifiedAt, archivedAt } = domain
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const canAct = !busy && !stale
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })

  function verify(method: DomainVerificationMethod) {
    if (!canAct) return
    void run(async () => {
      const updated = await client.verifyDomain(id, method, etag)
      setRecord({ ...updated, value: { ...updated.value, proof } })
    })
  }
  return <>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className="min-w-0 wrap-anywhere"><PageHeading>{hostname}</PageHeading></div><DomainStatus domain={domain} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={back}>{t('domains.back')}</Button>
        {archivedAt ? <Button disabled={!canAct} onClick={() => void run(async () => {
          await client.restoreDomain(id, etag)
          setRecord(await client.domain(id))
        })}>{t('domains.restore')}</Button> : <Archive hostname={hostname} busy={!canAct}
          archive={() => void run(async () => { await client.archiveDomain(id, etag); back() })} />}
      </div>
    </div>
    <div className="grid min-w-0 content-start items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,24rem)]">
      <div className="grid min-w-0 gap-3">
        {!archivedAt && !verifiedAt && proof && <Verification key={proof} domain={{ ...domain, proof }} verify={verify} busy={!canAct} />}
        {!archivedAt && !verifiedAt && !proof && <p role="status">{t('domains.proofUnavailable')}</p>}
        {!archivedAt && verifiedAt && <Card className="grid gap-2">
          <h2 className="m-0 text-lg font-semibold">{t('domains.verified')}</h2>
          <p className="m-0 text-sm text-(--wf-color-muted)">{t('domains.verifiedDescription')}</p>
        </Card>}
        {archivedAt && <Card><p className="m-0 text-sm">{t('domains.restoreDescription')}</p></Card>}
        <RequestError error={error} />
        {error ? <Button variant="secondary" className="justify-self-start" disabled={busy} onClick={() => {
          void run(async () => setRecord(await client.domain(id)))
        }}>{t('settings.reload')}</Button> : null}
      </div>
      <Card className="grid gap-3">
        <h2 className="m-0 text-sm font-semibold">{t('domains.registration')}</h2>
        <dl className="m-0 grid gap-3 text-sm">
          <div><dt className="text-(--wf-color-muted)">{t('domains.addedOn')}</dt>
            <dd className="m-0"><time dateTime={domain.createdAt}>{date.format(new Date(domain.createdAt))}</time></dd></div>
          {verifiedAt && <div><dt className="text-(--wf-color-muted)">{t('domains.verifiedOn')}</dt>
            <dd className="m-0"><time dateTime={verifiedAt}>{date.format(new Date(verifiedAt))}</time></dd></div>}
          <div><dt className="text-(--wf-color-muted)">{t('domains.tls')}</dt>
            <dd className="m-0">{t(`domains.tls.${domain.tlsStatus}`)}</dd></div>
        </dl>
      </Card>
    </div>
  </>
}
