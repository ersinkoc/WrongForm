import { v } from '@oxog/vld'
import { formPublicationSchema as publication } from '@wrongform/builder-core'
import { pluginIdSchema, versionSchema } from '@wrongform/kernel'

export { publishFormSchema } from '@wrongform/builder-core'
export type { FormPublicationInput } from '@wrongform/builder-core'
export const formPublicationSchema = publication.extend({ pluginLock: v.record(pluginIdSchema, versionSchema) })
