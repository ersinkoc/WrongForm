import { v } from '@oxog/vld'
import { resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { WrongformKernelOptions } from '@wrongform/kernel'
import {
  accessLinkIdSchema, bulkAccessLinksSchema, bulkLinkLimit, emailLinkLimit, issuedBulkAccessLinksSchema, linkRecipientSchema,
} from '../../api/schemas/access-links.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import type { withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { readCsvRecords } from '../imports/csv.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { insertTokenLink, linkAddress, linkColumns, readLink, readTenantSlug } from './link-records.js'
import { registerAccessLinkLocations } from './link-locations.js'

type Recipient = v.infer<typeof linkRecipientSchema>
type Issued = Pick<v.infer<typeof issuedBulkAccessLinksSchema>['items'][number], 'link' | 'url'>
type DeliveryState = v.infer<typeof issuedBulkAccessLinksSchema>['items'][number]['delivery']
const receipt = v.strictObject({ ids: v.array(accessLinkIdSchema).min(1).max(bulkLinkLimit) })

export interface BulkLinkDelivery {
  readonly notify: NonNullable<WrongformKernelOptions['platformNotify']>
  ready(): Promise<boolean>
}

function csvRecipients(csv: string): Recipient[] {
  const records = readCsvRecords(csv)
  const headers = records.next().value?.map((cell: string) => cell.trim().toLowerCase()) ?? []
  const emailColumn = headers.indexOf('email')
  const nameColumn = headers.indexOf('name')
  if (emailColumn < 0 || headers.length !== (nameColumn < 0 ? 1 : 2)) {
    throw new WfError('validation.link_csv_header', 'Expected email and optional name columns')
  }
  const recipients = []
  for (const row of records) {
    if (recipients.length === bulkLinkLimit) throw new WfError('validation.link_bulk_limit', 'Too many recipients')
    const email = row[emailColumn]
    const name = row[nameColumn]?.trim()
    const parsed = linkRecipientSchema.safeParse({ email, ...(name && { name }) })
    if (!parsed.success || row.length !== headers.length) {
      throw new WfError('validation.link_recipient', `Invalid recipient on CSV row ${recipients.length + 2}`)
    }
    recipients.push(parsed.data)
  }
  return recipients
}

async function sendLink(item: Issued, delivery: BulkLinkDelivery | undefined, formTitle: string, locale: string): Promise<DeliveryState> {
  if (item.url === null) return 'replayed'
  if (!delivery || !item.link.recipient) return 'not_requested'
  try {
    await delivery.notify.send({ to: item.link.recipient.email, template: 'form-link', locale, data: { formTitle, url: item.url } })
    return 'sent'
  } catch {
    return 'failed'
  }
}

export function createBulkLinkRoute(withScope: ReturnType<typeof withFormScope>, fallbackOrigin: URL, delivery?: BulkLinkDelivery): HttpRoute {
  return jsonBodyRoute({
    path: '/api/v1/forms/{id}/links/bulk', method: 'post', operationId: 'createBulkFormAccessLinks', summary: 'Create personal links in a batch',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }, idempotencyKey],
    body: bulkAccessLinksSchema, maxBodyBytes: 262_144, responses: {
      201: { description: 'Created personal links and delivery outcomes', schema: issuedBulkAccessLinksSchema },
    },
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    const { items, title, locale } = await withScope(async (tx, scope, authority) => {
      const { tenantId, actor, locale } = scope
      const { title } = await loadForm(tx, scope, formId, 'links:manage', true, authority)
      const recipients: readonly Recipient[] = 'csv' in input ? csvRecipients(input.csv) : input.recipients
      if (recipients.length === 0 || new Set(recipients.map(({ email }) => email)).size !== recipients.length) {
        throw new WfError('validation.link_bulk_recipients', 'Add at least one recipient and use each email once')
      }
      const { sendEmail = false, opensAt = null, closesAt = null, maxSubmissions = null } = input
      if (sendEmail && recipients.length > emailLinkLimit) throw new WfError('validation.link_email_limit', 'Too many email recipients')
      const origin = await resolveInstallationPublicUrl(authority, fallbackOrigin)
      const slug = await readTenantSlug(authority, tenantId)
      const addresses = new Map<string, string>()
      const { ids } = await replayCreation(tx, { tenantId, actorId: actor.id, operation: 'form.link.bulk' },
        request.headers.get('idempotency-key'), [formId, canonicalJsonHash({ recipients, sendEmail, opensAt, closesAt, maxSubmissions })], receipt, async () => {
          if (sendEmail && !await delivery?.ready()) throw new WfError('plugin.unavailable', 'Form link email delivery is unavailable')
          const ids = []
          for (const recipient of recipients) {
            const { id, token } = await insertTokenLink(tx, scope, formId, { kind: 'personal', recipient, opensAt, closesAt, maxSubmissions })
            ids.push(id)
            addresses.set(id, linkAddress(origin, '/l/' + token))
          }
          return { ids }
        })
      await registerAccessLinkLocations(tx, authority, tenantId, formId, ids)
      const rows = await tx.query(`
        SELECT ${linkColumns} FROM core.access_links WHERE tenant_id = $1 AND form_id = $2 AND id = ANY($3)
      `, [tenantId, formId, ids])
      const records = new Map(rows.map(row => [row.id, row]))
      const items = ids.map(id => ({ link: readLink(records.get(id), slug, origin), url: addresses.get(id) ?? null }))
      return { items, title, locale }
    })
    const results = []
    for (let offset = 0; offset < items.length; offset += 5) {
      results.push(...await Promise.all(items.slice(offset, offset + 5).map(async item => ({
        ...item, delivery: await sendLink(item, input.sendEmail ? delivery : undefined, title, locale),
      }))))
    }
    return jsonResponse({ items: results }, 201, { 'Cache-Control': 'no-store' })
  })
}
