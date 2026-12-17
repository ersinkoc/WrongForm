import { v } from '@oxog/vld'
import { defineBuilder } from '@wrongform/plugin-sdk/client'
import type { DashboardWidgetInspectorProps, DashboardWidgetProps } from '@wrongform/plugin-sdk/client'
import { Field, Textarea } from '@wrongform/ui'

const configSchema = v.object({ note: v.string() })
const resultSchema = v.object({ paragraphs: v.array(v.string()) })

function NoteInspector({ config, locale, onChange, disabled }: DashboardWidgetInspectorProps) {
  const note = configSchema.safeParse(config).data?.note ?? ''
  const label = locale.toLowerCase().split('-')[0] === 'tr' ? 'Pano notu' : 'Dashboard note'
  return <Field label={label} required>{control =>
    <Textarea {...control} value={note} disabled={disabled} rows={4} maxLength={1_000}
      onChange={event => onChange({ note: event.target.value })} />}</Field>
}

function Note({ data }: DashboardWidgetProps) {
  const { paragraphs } = resultSchema.parse(data)
  return <div>{paragraphs.map((line, index) => <p key={index}>{line}</p>)}</div>
}

export default defineBuilder(ctx => {
  ctx.dashboardWidgets.register({ name: 'team-note', component: Note, inspector: NoteInspector })
})
