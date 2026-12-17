import { v } from '@oxog/vld'

const columns = 12
const rows = 256
const widgetLimit = 48
const widgetId = v.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/u)
const widgetType = v.string().regex(/^[a-z][a-z0-9-]{1,39}\/[a-z][a-z0-9-]{0,62}$/u)
const workspaceId = v.string().regex(/^ws_[0-9A-HJKMNP-TV-Z]{26}$/u)
const roleKey = v.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u)

export const dashboardWidgetSizeSchema = v.strictObject({
  w: v.number().int().min(1).max(columns),
  h: v.number().int().min(1).max(rows),
})

const box = dashboardWidgetSizeSchema.extend({
  widgetId,
  x: v.number().int().min(0).max(columns - 1),
  y: v.number().int().min(0).max(rows - 1),
}).refine(cell => cell.x + cell.w <= columns && cell.y + cell.h <= rows, 'Widget position is outside the dashboard grid.')

const widget = v.strictObject({ id: widgetId, type: widgetType, config: v.json() })
const visibility = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('private') }),
  v.strictObject({ kind: v.literal('tenant') }),
  v.strictObject({ kind: v.literal('roles'), roleKeys: v.array(roleKey).min(1).max(64)
    .refine(keys => new Set(keys).size === keys.length, 'Choose distinct dashboard roles.') }),
])

function overlaps(left: v.infer<typeof box>, right: v.infer<typeof box>) {
  return left.x < right.x + right.w && right.x < left.x + left.w &&
    left.y < right.y + right.h && right.y < left.y + left.h
}

export const dashboardDefinitionSchema = v.strictObject({
  name: v.string().trim().min(1).max(160).regex(/^[^\p{Cc}]+$/u),
  workspaceId: workspaceId.exactOptional(),
  visibility,
  layout: v.array(box).max(widgetLimit),
  widgets: v.array(widget).max(widgetLimit),
}).refine(({ layout, widgets }) => {
  const ids = new Set(widgets.map(item => item.id))
  const placed = new Set(layout.map(item => item.widgetId))
  return ids.size === widgets.length && placed.size === layout.length && ids.size === placed.size &&
    layout.every(item => ids.has(item.widgetId))
}, 'Each dashboard widget must have one matching grid position.')
  .refine(({ layout }) => !layout.some((item, index) => layout.slice(index + 1).some(other => overlaps(item, other))),
    'Dashboard widgets cannot overlap.')

export type DashboardDefinition = v.infer<typeof dashboardDefinitionSchema>
