import { WfError } from '@wrongform/kernel'
import type { DatabasePools, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { respondentMapPlacesSchema, respondentMapSearchSchema, respondentMapTileSchema, respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { formUsesMap } from '../builder-catalog/contributions.js'
import type { MapService } from '../maps/map-service.js'
import { withRespondentSession } from './session-access.js'

const windowMs = 60_000

/** Coordinates and search text travel in the request body, so that access logs do not record where a respondent looks. */
export function createRespondentMapRoutes({ database, kernel, maps, content }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'registries' | 'requests'>
  readonly maps: MapService | undefined
  readonly content?: Pick<TenantContentRouter, 'write'>
}): HttpRoute[] {
  const parameters = [{ in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }] as const
  const failures = {
    401: { description: 'Missing, expired or invalid form session credential' }, 404: { description: 'The published form has no map' },
    410: { description: 'Closed form link' }, 429: { description: 'Too many requests' }, 503: { description: 'The map service is unavailable' },
  }
  async function openMap({ request, params, customDomain }: HttpRequest) {
    const id = respondentSessionIdSchema.parse(params.id)
    const { now } = kernel.requests.require()
    return withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (_tx, { form, session }) => {
      if (!maps || !formUsesMap(kernel.registries, form.schema.nodes)) throw new WfError('respondent.map.not_found', 'The published form has no map')
      return { id, maps, locale: session.locale }
    }, { includeContacts: false, renew: false, ...(content && { content }) })
  }

  return [jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/map/tile', method: 'post', operationId: 'readRespondentMapTile', summary: 'Read one image of the form map',
    parameters, body: respondentMapTileSchema, maxBodyBytes: 256,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-map-tile-ip', subject: clientIp ?? 'unavailable', limit: 1_800, windowMs }),
    responses: { 200: { description: 'Map image', contentType: 'image/png' }, 422: { description: 'The tile does not exist' }, ...failures },
  }, async (event, tile) => {
    const { id, maps: service } = await openMap(event)
    await event.consumeRateLimit({ namespace: 'respondent-map-tile-session', subject: id, limit: 600, windowMs })
    const { bytes, mime } = await service.tile(tile)
    return new Response(bytes, { headers: { 'Content-Type': mime, 'Cache-Control': 'no-store' } })
  }), jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/map/search', method: 'post', operationId: 'searchRespondentMap', summary: 'Find places for the form map',
    parameters, body: respondentMapSearchSchema, maxBodyBytes: 2_048,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-map-search-ip', subject: clientIp ?? 'unavailable', limit: 60, windowMs }),
    responses: { 200: { description: 'Matching places', schema: respondentMapPlacesSchema }, 422: { description: 'Invalid search text' }, ...failures },
  }, async (event, { text }) => {
    const { id, maps: service, locale } = await openMap(event)
    if (!service.search) throw new WfError('respondent.map.not_found', 'The form map has no search')
    await event.consumeRateLimit({ namespace: 'respondent-map-search-session', subject: id, limit: 15, windowMs })
    return jsonResponse({ places: await service.search(text, locale) }, 200, { 'Cache-Control': 'no-store' })
  })]
}
