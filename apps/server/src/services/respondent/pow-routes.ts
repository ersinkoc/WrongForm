import { v } from '@oxog/vld'
import { WfError, type DatabasePools, type FormProofFactory, type FormProofScope, type RequestContextStore, type TenantContentReader } from '@wrongform/kernel'
import { accessLinkLocatorSchema } from '../../api/schemas/access-links.js'
import { formSlugSchema } from '../../api/schemas/forms.js'
import { slugSchema as tenantSlugSchema } from '../../api/schemas/platform-tenancy.js'
import { respondentProofChallengeSchema } from '../../api/schemas/respondent.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { identifyAccessLink, readRuntimeContent, resolveIdentifiedAccessLink } from '../links/access-link.js'

type ProofService = ReturnType<FormProofFactory>
const windowMs = 10 * 60 * 1_000

export const expectedRespondentVersion = {
  in: 'header', name: 'X-WF-Form-Version', required: false, schema: v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u),
} as const

export function createRespondentProofRoute({ database, requests, proof, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly proof: ProofService
  readonly content?: Pick<TenantContentReader, 'read'>
}): HttpRoute {
  return {
    path: '/api/public/v1/pow/challenge', method: 'get', operationId: 'getRespondentProofChallenge',
    summary: 'Get a single-use proof challenge for a protected form', parameters: [
      expectedRespondentVersion,
      { in: 'query', name: 'tenantSlug', required: false, schema: tenantSlugSchema, repetition: 'handler' },
      { in: 'query', name: 'slug', required: false, schema: formSlugSchema, repetition: 'handler' },
    ],
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-proof-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs }),
    responses: { 200: { description: 'Proof challenge', schema: respondentProofChallengeSchema } },
    async handler({ request, consumeRateLimit, customDomain }) {
      const authorization = request.headers.get('authorization')
      const { searchParams } = new URL(request.url)
      const tenants = searchParams.getAll('tenantSlug')
      const slugs = searchParams.getAll('slug')
      const parsed = accessLinkLocatorSchema.safeParse(authorization === null ? { tenantSlug: tenants[0], slug: slugs[0] }
        : { token: /^Bearer ([A-Za-z0-9_-]{43})$/iu.exec(authorization)?.[1] })
      if (!parsed.success || tenants.length > 1 || slugs.length > 1 || authorization !== null && (tenants.length > 0 || slugs.length > 0)) {
        throw new WfError('validation.pow_link', 'Supply one form link')
      }
      const location = await identifyAccessLink(database, parsed.data, customDomain?.tenantId, content)
      if (!location) throw new WfError('link.not_found', 'The link was not found')
      const { tenantId, linkId } = location
      await consumeRateLimit({ namespace: 'respondent-proof-link', subject: linkId, limit: 600, windowMs })
      const { now } = requests.require()
      const open = await readRuntimeContent(database, tenantId, content, tx => resolveIdentifiedAccessLink(tx, location, now))
      if (open.kind === 'closed') throw new WfError('link.closed', 'The form is not accepting responses from this link')
      if (open.kind !== 'open') throw new WfError('link.not_found', 'The link was not found')
      const { versionId, schema } = open.form
      const expected = request.headers.get('x-wf-form-version')
      if (expected !== null && expected !== versionId) throw new WfError('conflict.form_version', 'The form changed. Open the link again.')
      const level = schema.settings.antiAbuse.pow
      if (level === 'off') throw new WfError('pow.not_found', 'The form does not require a proof challenge')
      const scope: FormProofScope = { tenantId, linkId, versionId, level }
      return jsonResponse(await proof.issue(scope, now), 200, { 'Cache-Control': 'private, no-store' })
    },
  }
}
