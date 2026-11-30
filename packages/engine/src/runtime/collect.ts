import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import type { FormValues } from '@wrongform/schema'
import type { EngineRegistry } from '../analysis/analyze-form.js'
import type { FormCells } from './cells.js'
import type { Navigation } from './navigation.js'
import { validateField } from './validation.js'
import type { FormIssue } from './validation.js'

export function collectSubmission(
  cells: FormCells,
  navigation: Navigation,
  registry: EngineRegistry,
  replay: boolean,
  report: (results: ReadonlyMap<string, readonly FormIssue[]>) => void,
): Result<FormValues, FormIssue[]> {
  const route = navigation.replay()
  if (route.exhausted || cells.exhausted()) return Err([{ path: [], code: 'engine.budget_exceeded', message: 'engine.budget_exceeded' }])
  if (route.cycle) return Err([{ path: [route.cycle], code: 'core.navigation_cycle', message: 'core.navigation_cycle' }])
  if (!replay) {
    const missed = [...route.pages].filter(page => !navigation.hasVisited(page))
    if (missed.length) return Err(missed.map(page => ({ path: [page], code: 'core.page_unvisited', message: 'core.page_unvisited' })))
  }
  const projected = new Map<string, FormValues[string]>()
  const results = new Map<string, readonly FormIssue[]>()
  for (const field of cells.fields()) {
    if (!route.pages.has(field.page)) continue
    const validated = validateField(field, registry)
    results.set(field.id, validated.issues)
    if (validated.value !== undefined) projected.set(field.id, validated.value)
  }
  const issues = [...results.values()].flat()
  const result = issues.length ? Err(issues) : Ok(cells.project(route.pages, projected))
  report(results)
  return result
}
