import { dataKeySchema } from '@wrongform/kernel'
import type { FormSchema } from '@wrongform/builder-core'
import { respondentLinkContextSchema } from '../../api/schemas/respondent.js'
import { respondentDevice } from './device.js'

export function prepareRespondentValues(schema: FormSchema, prefill: Readonly<Record<string, unknown>>,
  configuredLocks: readonly string[], urlPrefill: Readonly<Record<string, string>>, userAgent?: string | null) {
  const locked = new Set(configuredLocks)
  const declared = new Set<string>()
  const allowedUrl = new Set<string>()
  const blockedUrl = new Set(locked)
  for (const node of Object.values(schema.nodes)) {
    if (!('key' in node) || !dataKeySchema.safeParse(node.key).success) continue
    declared.add(node.key)
    if (Object.hasOwn(prefill, node.key)) allowedUrl.add(node.key)
    if (node.type !== 'core-fields/hidden' || node.props.source !== 'url') continue
    const parameter = dataKeySchema.safeParse(node.props.param)
    if (!parameter.success || parameter.data === 'constructor' || parameter.data === 'prototype' ||
        node.logic?.value !== '$link.url.' + parameter.data) continue
    if (locked.has(node.key)) blockedUrl.add(parameter.data)
    else allowedUrl.add(parameter.data)
  }

  const url = Object.fromEntries(Object.entries(urlPrefill).filter(([key]) => allowedUrl.has(key) && !blockedUrl.has(key)))
  const initialValues = Object.fromEntries(Object.entries(prefill).filter(([key]) => declared.has(key))
    .map(([key, value]) => [key, Object.hasOwn(url, key) ? url[key] : value]))
  const device = respondentDevice(schema, userAgent)
  return {
    initialValues,
    lockedKeys: [...locked].filter(key => declared.has(key)),
    linkContext: respondentLinkContextSchema.parse({ prefill, url, ...(device && { device }) }),
  }
}
