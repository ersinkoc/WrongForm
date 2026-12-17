import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { DashboardWidgetReport } from '@wrongform/plugin-sdk'

const config = v.strictObject({ note: v.string().trim().min(1).max(1_000) })

export default defineServer(ctx => {
  ctx.dashboardWidgets.register({
    name: 'team-note', label: { en: 'Team note', tr: 'Ekip notu' }, icon: 'file', defaultSize: { w: 6, h: 2 },
    configSchema: config,
    async query({ note }, { locale }): Promise<DashboardWidgetReport<{ readonly paragraphs: readonly string[] }>> {
      const title = locale.toLowerCase().split('-')[0] === 'tr' ? 'Ekip notu' : 'Team note'
      return { kind: 'extension', title, summary: note, data: { paragraphs: note.split('\n').map(line => line.trim()).filter(Boolean) } }
    },
  })
})
