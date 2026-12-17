import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'

const paramsSchema = v.strictObject({
  limit: v.number().int().min(1).max(200).meta({ title: 'Review limit' }),
})

export default defineServer(ctx => {
  ctx.inboxActions.register({
    name: 'review-batch',
    label: { en: 'Check review batch', tr: 'İnceleme grubunu kontrol et' },
    icon: 'check',
    permission: 'submissions:read',
    scope: 'bulk',
    paramsSchema,
    async run({ submissionIds, params }) {
      const count = submissionIds.length
      const { limit } = params
      return { message: count <= limit
        ? { en: `${count} selected · within the limit of ${limit}.`, tr: `${count} yanıt seçildi · ${limit} yanıtlık sınırın içinde.` }
        : { en: `${count} selected · exceeds the limit of ${limit}.`, tr: `${count} yanıt seçildi · ${limit} yanıtlık sınırı aşıyor.` } }
    },
  })
})
