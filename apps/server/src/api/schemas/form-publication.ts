import { v } from '@oxog/vld'
import { formPublicationSchema as publication, formVersionDetailSchema as detail } from '@wrongform/builder-core'
import { pluginIdSchema, versionSchema } from '@wrongform/kernel'

export { formVersionSummary, formVersionsSchema, publishFormSchema } from '@wrongform/builder-core'
export type { FormPublicationInput } from '@wrongform/builder-core'
export const formPublicationSchema = publication.extend({ pluginLock: v.record(pluginIdSchema, versionSchema) })
export const formVersionDetailSchema = detail.extend({ pluginLock: v.record(pluginIdSchema, versionSchema) })
