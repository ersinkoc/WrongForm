import type { ScimUserProtocol, ScimUserRecord } from '@wrongform/plugin-sdk'
import { parseScimList, parseScimUser, parseScimUserPatch, scimInput, scimList, scimUrns } from './protocol.js'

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
  readList: parameters => scimInput(() => parseScimList(parameters, 'userName')),
  readUser: body => scimInput(() => {
    const { userName, displayName, externalId, active } = parseScimUser(body)
    return { userName, active, ...(displayName !== undefined && { displayName }), ...(externalId !== undefined && { externalId }) }
  }),
  readPatch: body => scimInput(() => parseScimUserPatch(body)),
  writeUser: user,
  writeList: ({ items, totalResults, startIndex }, base) => scimList(items.map(record => user(record, base)), totalResults, startIndex),
}
