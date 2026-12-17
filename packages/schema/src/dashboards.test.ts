import { expect, test } from 'vitest'
import { dashboardDefinitionSchema } from './dashboards.js'

const input = {
  name: '  Operations  ', workspaceId: 'ws_01M96AJ50E0RPA5YPNEPKYMAKG', visibility: { kind: 'roles', roleKeys: ['owner', 'admin'] },
  widgets: [{ id: 'submissions', type: 'analytics/kpi', config: { metric: 'submissions' } },
    { id: 'totals', type: 'analytics/funnel', config: {} }],
  layout: [{ widgetId: 'submissions', x: 0, y: 1, w: 6, h: 2 }, { widgetId: 'totals', x: 6, y: 0, w: 6, h: 3 }],
}

test('validates dashboard definitions and allows adjoining grid cells and empty dashboards', () => {
  expect(dashboardDefinitionSchema.parse(input)).toEqual({ ...input, name: 'Operations' })
  expect(dashboardDefinitionSchema.parse({ name: 'Empty dashboard', visibility: { kind: 'private' }, widgets: [], layout: [] }))
    .toMatchObject({ widgets: [] })
})

test('rejects invalid roles, ambiguous widget identities and unusable positions', () => {
  const [left, right] = input.layout
  for (const changes of [
    { visibility: { kind: 'roles', roleKeys: ['owner', 'owner'] } },
    { visibility: { kind: 'roles', roleKeys: [] } },
    { workspaceId: 'other' },
    { widgets: [...input.widgets, input.widgets[0]] },
    { widgets: [{ id: 'submissions', type: 'naked-type', config: {} }, input.widgets[1]] },
    { layout: [left] },
    { layout: [left, { ...right, widgetId: 'another' }] },
    { layout: [left, { ...right, widgetId: 'submissions' }] },
    { layout: [left, { ...right, x: 5 }] },
    { layout: [left, { ...right, x: 7 }] },
    { layout: [left, { ...right, y: 254 }] },
  ]) expect(dashboardDefinitionSchema.safeParse({ ...input, ...changes }).success, JSON.stringify(changes)).toBe(false)
})
