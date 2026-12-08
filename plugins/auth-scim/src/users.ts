import type { ScimInput, ScimUserProtocol, ScimUserRecord } from '@wrongform/plugin-sdk'
import { parseScimList, parseScimUser, parseScimUserPatch, scimList, ScimRequestError, scimUrns } from './protocol.js'

function input<Value>(read: () => Value): ScimInput<Value> {
  try {
    return { ok: true, value: read() }
  } catch (error) {
    if (!(error instanceof ScimRequestError)) throw error
    return { ok: false, type: error.scimType, detail: error.message }
  }
}

function user(record: ScimUserRecord, base: string) {
  return {
    schemas: [scimUrns.user], id: record.id, userName: record.userName, active: record.active,
    ...(record.displayName !== null && { displayName: record.displayName }),
    ...(record.externalId !== null && { externalId: record.externalId }),
    meta: {
      resourceType: 'User', created: record.createdAt.toISOString(), lastModified: record.updatedAt.toISOString(),
      location: `${base}/Users/${encodeURIComponent(record.id)}`,
    },
  }
}

export const scimUsers: ScimUserProtocol = {
  readList: parameters => input(() => parseScimList(parameters, 'userName')),
  readUser: body => input(() => {
    const { userName, displayName, externalId, active } = parseScimUser(body)
    return { userName, active, ...(displayName !== undefined && { displayName }), ...(externalId !== undefined && { externalId }) }
  }),
  readPatch: body => input(() => parseScimUserPatch(body)),
  writeUser: user,
  writeList: ({ items, totalResults, startIndex }, base) => scimList(items.map(record => user(record, base)), totalResults, startIndex),
}
