import type { ScimGroupProtocol, ScimGroupRecord } from '@wrongform/plugin-sdk'
import { parseScimGroup, parseScimGroupPatch, parseScimList, scimInput, scimList, scimUrns } from './protocol.js'

function group(record: ScimGroupRecord, base: string) {
  return {
    schemas: [scimUrns.group], id: record.id, displayName: record.displayName,
    ...(record.externalId !== null && { externalId: record.externalId }),
    members: record.members.map(value => ({ value, $ref: `${base}/Users/${encodeURIComponent(value)}` })),
    meta: {
      resourceType: 'Group', created: record.createdAt.toISOString(), lastModified: record.updatedAt.toISOString(),
      location: `${base}/Groups/${encodeURIComponent(record.id)}`,
    },
  }
}

export const scimGroups: ScimGroupProtocol = {
  readList: parameters => scimInput(() => parseScimList(parameters, 'displayName')),
  readGroup: body => scimInput(() => {
    const { displayName, externalId, members } = parseScimGroup(body)
    return { displayName, members: members.map((member: { readonly value: string }) => member.value),
      ...(externalId !== undefined && { externalId }) }
  }),
  readPatch: body => scimInput(() => parseScimGroupPatch(body)),
  writeGroup: group,
  writeList: ({ items, totalResults, startIndex }, base) => scimList(items.map(record => group(record, base)), totalResults, startIndex),
}
