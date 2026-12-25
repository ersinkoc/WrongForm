import { v } from '@oxog/vld'
import { digestOpaqueToken, formValuesSchema, newId, WfError } from '@wrongform/kernel'
import type { InstallationKeySource, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { canonicalJsonHash } from '../canonical-json.js'
import { claimAccessLinkUse } from '../links/access-link.js'
import { createProtectedReceiptContact } from '../notify/protected-receipt-contact.js'
import { receiptRecipient } from '../notify/receipt-recipient.js'
import { verificationField } from '../respondent/verification-fields.js'
import type { SubmissionTiming } from '../respondent/time-limits.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { enforceMonthlySubmissionLimit } from '../tenancy/tenant-usage.js'
import { createSubmissionEditToken, createSubmissionTrackingToken } from './submission-edit-token.js'
import type { createProtectedResponseValues } from './protected-values.js'
import { partitionResponseValues, protectedResponseEventValues } from './sensitive.js'
import { projectedFields } from './submission-fields.js'
import { attachSubmissionFiles, lockSubmissionFiles } from './submission-files.js'
import { createSubmissionIdentityDigest } from './verified-email.js'

const safePositiveInteger = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const emailAddress = v.email()
const extraMetadata = v.record(v.json<unknown>())
const tagList = v.array(v.string().trim().min(1).max(64)).max(32)

function verifiedHashes({ link, form, verified }: StoredRespondent, digest: ReturnType<typeof createSubmissionIdentityDigest>) {
  const make = (channel: 'email' | 'phone', value: string | undefined) => value === undefined ? null : digest(link.tenantId, form.id, channel, value)
  return { email: make('email', verified.email?.toLowerCase()), phone: make('phone', verified.phone) }
}

function respondentEmail({ verified, form }: StoredRespondent, values: Readonly<Record<string, unknown>>) {
  if (verified.email) return verified.email
  for (const field of projectedFields(form.schema, values)) {
    if (field.node.type === 'core-fields/email') return emailAddress.safeParse(field.value).data ?? null
  }
  return null
}

async function lockFormAndCheckIdentity(tx: SqlExecutor, { link, form, session }: StoredRespondent, now: Date,
  hashes: ReturnType<typeof verifiedHashes>) {
  const { tenantId } = link
  const { limits } = form.schema.settings
  const [locked] = await tx.query(`
    SELECT id FROM core.forms WHERE tenant_id = $1 AND id = $2 AND status = 'published' AND deleted_at IS NULL
    FOR NO KEY UPDATE
  `, [tenantId, form.id])
  if (!locked || (limits.opensAt !== undefined && Date.parse(limits.opensAt) > now.getTime()) ||
      (limits.closesAt !== undefined && Date.parse(limits.closesAt) <= now.getTime())) {
    throw new WfError('link.closed', 'The form is not accepting responses')
  }

  if (limits.onePer === 'none') return
  const subject = limits.onePer === 'session' ? session.id : limits.onePer === 'verifiedEmail' ? hashes.email : hashes.phone
  const field = limits.onePer === 'session' ? 'session_id' : limits.onePer === 'verifiedEmail' ? 'verified_email_hash' : 'verified_phone_hash'
  if (subject === null) throw new WfError('validation.submission_identity', 'Verify your contact details before submitting')
  const [previous] = await tx.query(`
    SELECT id FROM core.submissions WHERE tenant_id = $1 AND form_id = $2 AND ${field} = $3 LIMIT 1
  `, [tenantId, form.id, subject])
  if (previous) throw new WfError('conflict.submission_identity', 'This form has already received a response from this identity')
}

async function assignNumber(tx: SqlExecutor, { link, form }: StoredRespondent) {
  const [row] = await tx.query(`
    INSERT INTO core.form_submission_counters AS sequence (tenant_id, form_id, last_number) VALUES ($1,$2,1)
    ON CONFLICT (form_id) DO UPDATE SET last_number = sequence.last_number + 1
    WHERE sequence.tenant_id = EXCLUDED.tenant_id AND sequence.last_number < 9007199254740991
    RETURNING last_number::float8 AS number
  `, [link.tenantId, form.id])
  const number = safePositiveInteger.safeParse(row?.number)
  if (!number.success || (form.schema.settings.limits.maxSubmissions !== undefined && number.data > form.schema.settings.limits.maxSubmissions)) {
    throw new WfError('conflict.submission_limit', 'This form has reached its response limit')
  }
  return number.data
}

function applyBeforeSave(original: Readonly<Record<string, unknown>>, originalMetadata: Readonly<Record<string, unknown>>,
  updated: Readonly<Record<string, unknown>>) {
  const { meta, tags, ...immutable } = updated
  try {
    const metadata = extraMetadata.parse(meta)
    const { extra, ...fixedMetadata } = metadata
    const labels = tagList.parse(tags)
    if (canonicalJsonHash(immutable) === canonicalJsonHash(original) &&
        canonicalJsonHash(fixedMetadata) === canonicalJsonHash(originalMetadata) &&
        (extra === undefined || (extraMetadata.safeParse(extra).success &&
          new TextEncoder().encode(JSON.stringify(extra)).length <= 16_384))) {
      return { meta: { ...originalMetadata, ...(extra !== undefined && { extra }) }, tags: [...new Set(labels)] }
    }
  } catch {
    // Hook output is an internal plugin failure rather than a respondent error.
  }
  throw new WfError('hook.invalid_result', 'The submission hook can change only tags and extra metadata')
}

export function createSubmissionWriter(kernel: Pick<WrongformKernel, 'events' | 'hooks' | 'requests'>, masterKey: InstallationKeySource,
  protection?: Pick<ReturnType<typeof createProtectedResponseValues>, 'seal'>) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('server.infrastructure_unavailable', 'Submission storage requires the event outbox')
  const identityDigest = createSubmissionIdentityDigest(masterKey)

  const editTokenFor = createSubmissionEditToken(masterKey)
  const trackingTokenFor = createSubmissionTrackingToken(masterKey)
  const receiptContact = createProtectedReceiptContact(masterKey)
  return async (tx: SqlExecutor, respondent: StoredRespondent, { values, elapsedMs, now, device, timing }: {
    readonly values: Readonly<Record<string, unknown>>; readonly elapsedMs: number; readonly now: Date; readonly device?: 'desktop' | 'tablet' | 'mobile'
    readonly timing?: SubmissionTiming
  }, keyAuthority = tx) => {
    const { link, form, session } = respondent
    const { tenantId } = link
    const actor = { kind: 'respondent', id: session.id } as const
    const request = kernel.requests.require()
    const hashes = verifiedHashes(respondent, identityDigest)
    await lockFormAndCheckIdentity(tx, respondent, now, hashes)
    const files = await lockSubmissionFiles(tx, respondent, values)
    const number = await assignNumber(tx, respondent)
    if (await claimAccessLinkUse(tx, tenantId, link.id, now) === undefined) throw new WfError('link.closed', 'The form is not accepting responses from this link')

    const id = newId('sub')
    const canonical = formValuesSchema.parse(values)
    const protectedResponse = await protection?.seal(keyAuthority, { tenantId, submissionId: id }, form.schema, canonical,
      keyAuthority === tx ? undefined : { create: false })
    const stored = protectedResponse?.values ?? canonical
    const email = respondentEmail(respondent, canonical)
    const privateVerifiedEmail = respondent.verified.email !== undefined && verificationField(form.schema, 'email')?.sensitive === true
    const storedEmail = !privateVerifiedEmail && respondentEmail(respondent, stored) === email ? email : null
    const split = protectedResponse ?? partitionResponseValues(form.schema, canonical)
    const eventValues = 'eventValues' in split ? split.eventValues : protectedResponseEventValues(form.schema, split.plain, split.sensitive)
    const recipient = receiptRecipient(form.schema, values, email, respondent.verified.email)
    const emailKey = recipient?.settings.emailKey
    const needsPrivateContact = emailKey === undefined ? recipient?.address !== storedEmail : eventValues[emailKey] === '[encrypted]'
    const contact = recipient?.address && needsPrivateContact ? receiptContact.encrypt(tenantId, id, recipient.address) : null
    const original = { id, tenantId, formId: form.id, versionId: form.versionId, sessionId: session.id, linkId: link.id,
      number, status: 'new', values: eventValues }
    const utm = Object.fromEntries(Object.entries(session.linkContext.url)
      .filter(([key]) => ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id'].includes(key)))
    const draft = { ...original, meta: { source: 'web', locale: session.locale, durationMs: elapsedMs,
      ...(device && { device }), ...timing, ...(Object.keys(utm).length > 0 && { utm }) }, tags: [] }
    const editHours = form.schema.submit.editWindowHours ?? 0
    const editable = editHours > 0
    const editExpiry = editable ? new Date(Math.min(now.getTime() + editHours * 3_600_000, Date.parse('9999-12-31T23:59:59.999Z'))) : null
    const editHash = editable ? digestOpaqueToken(editTokenFor(tenantId, session.id, id)) : null
    const [tracked] = await tx.query(`SELECT 1 AS enabled FROM core.workflows w JOIN core.workflow_versions v
      ON v.tenant_id = w.tenant_id AND v.workflow_id = w.id AND v.version = w.current_version
      WHERE w.tenant_id = $1 AND w.form_id = $2 AND w.status = 'published'
        AND v.definition #> '{settings,tracking,enabled}' = 'true'::jsonb LIMIT 1`, [tenantId, form.id])
    const trackingHash = tracked ? digestOpaqueToken(trackingTokenFor(tenantId, session.id, id)) : null
    const beforeSave = await kernel.requests.run({ ...request, tenantId, actor, locale: session.locale },
      () => kernel.hooks.run('submission.beforeSave', { submission: draft }, { tenantId, requestId: request.requestId }))
    const { meta, tags } = beforeSave.submission === draft ? draft : applyBeforeSave(original, draft.meta, beforeSave.submission)
    await tx.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, link_id, session_id, values, meta,
        respondent_email, verified_email_hash, verified_phone_hash, tags, created_at, updated_at, edit_token_hash, edit_token_expires_at, tracking_token_hash,
        receipt_recipient, receipt_recipient_key_version, encrypted_values, key_version, protected_email_hashes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$14,$15,$16,$17,$18::bytea,$19,$20::bytea,$21,$22::text[])
    `, [id, tenantId, form.id, form.versionId, number, link.id, session.id, stored, meta, storedEmail, hashes.email, hashes.phone, tags, now, editHash, editExpiry, trackingHash,
      contact?.ciphertext ?? null, contact?.keyVersion ?? null, protectedResponse?.encryptedValues ?? null, protectedResponse?.keyVersion ?? null,
      protectedResponse?.protectedEmailHashes ?? []])
    await enforceMonthlySubmissionLimit(tx, keyAuthority, tenantId, now)
    await attachSubmissionFiles(tx, tenantId, id, session.id, files)
    await tx.query(`
      INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, created_at) VALUES ($1,$2,$3,'created',$4::jsonb,$5)
    `, [newId('evt'), tenantId, id, { type: actor.kind, id: actor.id }, now])
    const event = await outbox.bind(tx, { tenantId, requestId: request.requestId, now, actor })
      .emit('submission.created', { formId: form.id, versionId: form.versionId, number, values: eventValues, meta }, { subject: { type: 'submission', id } })
    await tx.query("SELECT pg_catalog.pg_notify('wf_form', $1)", [form.id + ':responses'])
    return { id, number, status: draft.status, tags, createdAt: now.toISOString(), editable, tracked: trackingHash !== null, respondentEmail: email, eventId: event.id }
  }
}
