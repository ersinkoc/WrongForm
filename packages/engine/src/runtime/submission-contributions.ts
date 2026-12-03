import type { PageId } from '@wrongform/schema'
import type { FormCells } from './cells.js'
import type { ValuePath } from './form-engine.js'
import type { Navigation } from './navigation.js'
import type { OptionsRequest } from './options.js'
import type { RemoteRequest } from './remote.js'
import { emptyField } from './validation.js'
import type { ValidationField } from './validation.js'

export type SubmissionContributionRequest =
  | { kind: 'options'; path: ValuePath; request: OptionsRequest }
  | { kind: 'remote'; request: RemoteRequest }

function pendingFieldContribution(cells: FormCells, field: ValidationField): SubmissionContributionRequest | undefined {
  try {
    if (emptyField(field)) return
  } catch {
    // Final validation reports the field contribution failure at its path.
    return
  }
  if (field.cell('options.source') === null) {
    const request = cells.getOptionsRequest(field.path)
    if (request) return { kind: 'options', path: field.path, request }
  }
  for (const { id } of field.node.validations ?? []) {
    if (field.remote(id)) continue
    const request = cells.getRemoteRequest(id, field.path)
    if (request) return { kind: 'remote', request }
  }
}

export function pendingSubmissionContribution(cells: FormCells, navigation: Navigation): SubmissionContributionRequest | undefined {
  const route = navigation.replay()
  if (route.exhausted || cells.exhausted()) return
  const byPage = new Map<PageId, SubmissionContributionRequest>()
  for (const field of cells.fields()) {
    if (!field.visible || !field.enabled || !route.pages.has(field.page) || byPage.has(field.page)) continue
    const request = pendingFieldContribution(cells, field)
    if (request) byPage.set(field.page, request)
  }
  for (const page of route.pages) {
    const request = byPage.get(page)
    if (request) return request
  }
}
