import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'

const configSchema = v.strictObject({
  host: v.string().min(1).max(253).regex(/^[A-Za-z0-9._:-]+$/u),
  port: v.number().int().min(1).max(65_535).default(3310),
})

export default defineServer(ctx => {
  ctx.antivirus.register({
    name: 'clamav', configSchema,
    scan(stream, config) {
      const { scanClamAv } = ctx.antivirus
      if (!scanClamAv) throw new Error('The host ClamAV transport is unavailable')
      return scanClamAv(stream, config)
    },
  })
})
