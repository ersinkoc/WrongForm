import { v } from '@oxog/vld'
import type { AuditFilter } from '@wrongform/sdk'
import { Button, Card, Field, Input, Select } from '@wrongform/ui'
import { useCallback, useId, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useActiveTenantId, useApi, useResource, useTenantPermissions, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { PagedTable } from '../paged-table.js'
import { auditActionName, auditActions, auditSubjectName } from './audit-names.js'
import app from '../../app.module.css'
import styles from './settings.module.css'

const actorTypes = ['all', 'user', 'respondent', 'apiKey', 'system', 'plugin'] as const
const filterText = v.string().trim().max(160).refine(value => !value.includes('\0'), 'Expected text')
const localTime = v.string().transform(input => input ? new Date(input) : undefined)
  .refine(date => date === undefined || (date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999), 'Expected a valid time')
  .transform(date => date?.toISOString())
const filters = v.object({
  action: filterText.max(128).refine(value => value === '' || /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/u.test(value), 'Expected an event name'),
  actorType: v.enum(actorTypes), actorId: filterText, subjectType: filterText, subjectId: filterText,
  from: localTime, to: localTime,
}).refine(({ from, to }) => from === undefined || to === undefined || from <= to, 'Expected an ordered time range')

type List<Row> = (cursor?: string | null, signal?: AbortSignal) => Promise<{ readonly items: readonly Row[]; readonly nextCursor: string | null }>

/** Reads the first pages of a list. A failed list only leaves its records without a name. */
async function firstRecords<Row>(load: List<Row>, signal: AbortSignal): Promise<Row[]> {
  const records: Row[] = []
  let cursor: string | null = null
  try {
    for (let page = 0; page < 4; page += 1) {
      const result = await load(cursor, signal)
      records.push(...result.items)
      cursor = result.nextCursor
      if (!cursor) break
    }
  } catch { signal.throwIfAborted() }
  return records
}

/** Names of the records in the lists that the member may open. The audit history itself adds no access. */
function useRecordNames(): ReadonlyMap<string, string> {
  const client = useApi()
  const permissions = useTenantPermissions()
  const members = permissions.includes('members:manage')
  const roles = permissions.includes('roles:manage')
  const workspaces = permissions.includes('workspaces:manage')
  const forms = useWorkspacePermission('forms:read')
  const load = useCallback(async (signal: AbortSignal) => {
    const [memberList, roleList, workspaceList, formList] = await Promise.all([
      members ? firstRecords(client.members, signal) : [], roles ? firstRecords(client.roles, signal) : [],
      workspaces ? firstRecords(client.workspaces, signal) : [], forms ? firstRecords(client.forms, signal) : [],
    ])
    return new Map<string, string>([
      ...memberList.flatMap(({ id, userId, name, email }) => [[id, name || email], [userId, name || email]] as const),
      ...roleList.map(({ id, name }) => [id, name] as const), ...workspaceList.map(({ id, name }) => [id, name] as const),
      ...formList.map(({ id, title }) => [id, title] as const),
    ])
  }, [client, forms, members, roles, workspaces])
  const [names] = useResource(load)
  return names.kind === 'ready' ? names.value : new Map()
}

function Entry({ name, code }: { readonly name: string; readonly code: string | null }) {
  return <div>{name}{code !== null && code !== name && <p className={`${app.tableDescription} ${styles.auditCode}`}>{code}</p>}</div>
}

function AuditFilters({ onApply }: { readonly onApply: (filter: AuditFilter) => void }) {
  const { t, locale } = useMessages()
  const actions = useId()
  const [actorType, setActorType] = useState('all')
  const [invalid, setInvalid] = useState(false)
  // On phones the filters would push the history off the first screen.
  const [wide] = useState(() => window.matchMedia('(min-width: 40rem)').matches)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = filters.safeParse(Object.fromEntries(new FormData(event.currentTarget)))
    setInvalid(!parsed.success)
    if (!parsed.success) return
    const { action, actorType, actorId, subjectType, subjectId, from, to } = parsed.data
    const actor = { ...(actorType !== 'all' && { type: actorType }), ...(actorId && { id: actorId }) }
    const subject = { ...(subjectType && { type: subjectType }), ...(subjectId && { id: subjectId }) }
    onApply({
      ...(action && { action }), ...(Object.keys(actor).length && { actor }), ...(Object.keys(subject).length && { subject }),
      ...(from && { from }), ...(to && { to }),
    })
  }

  return <Card className={styles.auditFilters}>
    <details open={wide}>
      <summary>{t('audit.filters')}</summary>
      <form className={styles.form} onSubmit={submit}
        onReset={() => { setActorType('all'); setInvalid(false); onApply({}) }}>
        <fieldset className={`${styles.fields} ${styles.auditFields}`} aria-label={t('audit.filters')}>
          <Field label={t('audit.action')}>{control => <Input {...control} name="action" maxLength={128} list={actions} />}</Field>
          <datalist id={actions}>{Object.keys(auditActions).map(code => <option key={code} value={code}>{auditActionName(code, locale)}</option>)}</datalist>
          <Field label={t('audit.actorType')}>{control =>
            <Select name="actorType" triggerProps={control} value={actorType} onValueChange={setActorType}
              options={actorTypes.map(value => ({ value, label: t(`audit.actor.${value}`) }))} />}
          </Field>
          <Field label={t('audit.actorId')}>{control => <Input {...control} name="actorId" maxLength={160} />}</Field>
          <Field label={t('audit.subjectType')}>{control => <Input {...control} name="subjectType" maxLength={160} />}</Field>
          <Field label={t('audit.subjectId')}>{control => <Input {...control} name="subjectId" maxLength={160} />}</Field>
          <Field label={t('audit.from')}>{control => <Input {...control} name="from" type="datetime-local" />}</Field>
          <Field label={t('audit.to')}>{control => <Input {...control} name="to" type="datetime-local" />}</Field>
        </fieldset>
        {invalid && <p className={styles.error} role="alert">{t('audit.invalidFilters')}</p>}
        <div className={styles.rowActions}>
          <Button type="submit">{t('audit.apply')}</Button>
          <Button type="reset" variant="secondary">{t('audit.clear')}</Button>
        </div>
      </form>
    </details>
  </Card>
}

function AuditVerification() {
  const client = useApi()
  const { t } = useMessages()
  const [result, setResult] = useState<Awaited<ReturnType<typeof client.verifyAudit>> | null>(null)
  const verify = useAction()
  return <div className="flex flex-wrap items-center gap-3">
    <Button variant="secondary" disabled={verify.busy} onClick={() => void verify.run(async () => {
      setResult(null)
      setResult(await client.verifyAudit())
    })}>{t(verify.busy ? 'audit.checkingIntegrity' : 'audit.verifyIntegrity')}</Button>
    <RequestError error={verify.error} />
    {result && <p className={result.firstBrokenSeq ? styles.error : 'm-0'} role="status">{result.firstBrokenSeq
      ? t('audit.integrityIssue', { seq: result.firstBrokenSeq }) : t('audit.integrityVerified')}</p>}
  </div>
}

export default function Audit() {
  const client = useApi()
  const { t, locale } = useMessages()
  const [{ filter, revision }, setApplied] = useState<{ filter: AuditFilter; revision: number }>({ filter: {}, revision: 0 })
  const load = useCallback((cursor?: string | null, signal?: AbortSignal) => client.audit(cursor, signal, filter), [client, filter])
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const tenantId = useActiveTenantId()
  const names = useRecordNames()
  const title = t('navigation.audit')
  const empty = t(Object.keys(filter).length ? 'audit.noMatches' : 'audit.empty')
  return <>
    <div className={app.pageHeading}>
      <PageHeading>{title}</PageHeading>
      <AuditVerification key={tenantId} />
    </div>
    <AuditFilters onApply={filter => setApplied(current => ({ filter, revision: current.revision + 1 }))} />
    <PagedTable key={revision} heading={false} title={title} empty={empty} load={load} columns={[
      { id: 'time', header: t('audit.time'), stack: 'end', cell: entry => <time className="max-sm:text-xs max-sm:text-(--wf-color-muted)" dateTime={entry.occurredAt}>{dates.format(new Date(entry.occurredAt))}</time> },
      { id: 'action', header: t('audit.action'), rowHeader: true, cell: entry => <Entry name={auditActionName(entry.action, locale)} code={entry.action} /> },
      { id: 'actor', header: t('audit.actor'), cell: entry =>
        <Entry name={names.get(entry.actor.id ?? '') ?? t(`audit.actor.${entry.actor.type}`)} code={entry.actor.id} /> },
      { id: 'subject', header: t('audit.subject'), cell: entry => {
        const name = names.get(entry.subject.id ?? '')
        const type = auditSubjectName(entry.subject.type, locale)
        return <Entry name={name ? `${type} · ${name}` : type} code={entry.subject.id} />
      } },
    ]} />
  </>
}
