import { v } from '@oxog/vld'
import { localeSchema } from '@wrongform/kernel'
import { planIdSchema, planLimitsSchema, planSchema, tenantSchema } from './platform-tenancy.js'

const timezone = v.string().max(128).regex(/^[a-z][a-z0-9_+./-]*$/iu).refine(zone => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}, 'Expected an IANA time zone name.')
const color = v.string().regex(/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/iu).toLowerCase().nullable()
const branding = v.strictObject({ primary: color, primaryContrast: color })
const settings = v.strictObject({ locale: localeSchema, timezone, branding, pdfa: v.boolean().exactOptional() })
const settingsPatch = settings.partial().extend({ branding: branding.partial().exactOptional() })

export const tenantDetailsSchema = tenantSchema.extend({ settings })
export const updateTenantSettingsSchema = v.strictObject({
  name: tenantSchema.shape.name.exactOptional(), settings: settingsPatch.exactOptional(),
}).refine(({ name, settings }) => name !== undefined || settings?.locale !== undefined || settings?.timezone !== undefined || settings?.pdfa !== undefined ||
  Object.keys(settings?.branding ?? {}).length > 0, 'Choose at least one tenant field to update.')

export const storedTenantSettings = v.object({
  locale: localeSchema.catch('en'), timezone: timezone.catch('UTC'), pdfa: v.boolean().catch(false).exactOptional(),
  branding: v.object({ primary: color.catch(null), primaryContrast: color.catch(null) }).catch({ primary: null, primaryContrast: null }),
})

const usageCount = v.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const decimalBytes = v.string().regex(/^(0|[1-9]\d*)$/u)
export const tenantUsageSchema = v.strictObject({
  planId: planIdSchema, planName: planSchema.shape.name, limits: planLimitsSchema,
  usage: planLimitsSchema.extend({ forms: usageCount, members: usageCount, submissionsPerMonth: usageCount }),
  storage: v.strictObject({ retainedBytes: decimalBytes, reservedBytes: decimalBytes }),
})
