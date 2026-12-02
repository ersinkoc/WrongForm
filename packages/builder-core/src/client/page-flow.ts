import { analyzeForm } from '@wrongform/engine'
import type { EngineRegistry } from '@wrongform/engine'
import type { FormSchema, NavRule, Page, PageId } from '@wrongform/schema'
import { apply } from '../ops/apply.js'
import type { Op } from '../ops/types.js'

export interface PageFlowDraft {
  readonly visible: string
  readonly next: readonly Readonly<NavRule>[]
}

export type PageFlowError =
  | { readonly error: 'conflict' }
  | { readonly error: 'target' | 'invalid'; readonly field: 'visible' | number }

export function pageFlow(page: Page): PageFlowDraft {
  return { visible: page.visible ?? '', next: page.next ?? [] }
}

function sameBranches(left: PageFlowDraft['next'], right: PageFlowDraft['next']): boolean {
  return left.length === right.length && left.every((rule, index) =>
    rule.when === right[index]?.when && rule.goto === right[index]?.goto)
}

export function samePageFlow(left: PageFlowDraft, right: PageFlowDraft): boolean {
  return left.visible === right.visible && sameBranches(left.next, right.next)
}

export function planPageFlow(
  schema: FormSchema, pageId: PageId, original: PageFlowDraft, draft: PageFlowDraft, registry: EngineRegistry,
): PageFlowError | { readonly ops: readonly Op[] } {
  const pageIndex = schema.pages.findIndex(page => page.id === pageId)
  const page = schema.pages[pageIndex]
  if (!page || !samePageFlow(pageFlow(page), original)) return { error: 'conflict' }

  const visible = draft.visible.trim() ? draft.visible : ''
  const visibilityChanged = visible !== original.visible
  const branchesChanged = !sameBranches(original.next, draft.next)
  const ops: Op[] = []
  if (visibilityChanged) ops.push(visible
    ? { kind: 'page.set', pageId, path: ['visible'], value: visible }
    : { kind: 'page.unset', pageId, path: ['visible'] })
  if (branchesChanged) {
    const invalidTarget = draft.next.findIndex(({ goto }) => goto !== '$submit'
      && (goto === pageId || !schema.pages.some(target => target.id === goto)))
    if (invalidTarget !== -1) return { error: 'target', field: invalidTarget }
    ops.push(draft.next.length
      ? { kind: 'page.set', pageId, path: ['next'], value: [...draft.next] }
      : { kind: 'page.unset', pageId, path: ['next'] })
  }
  if (!ops.length) return { ops }
  let edited = schema
  for (const op of ops) {
    const result = apply(edited, op)
    if (!result.success) return { error: 'conflict' }
    edited = result.data.schema
  }
  const analysis = analyzeForm(edited, registry)
  if (!analysis.success) for (const { path } of analysis.error) {
    if (path[0] !== 'pages' || path[1] !== pageIndex) continue
    if (path[2] === 'visible' && visibilityChanged) return { error: 'invalid', field: 'visible' }
    if (path[2] === 'next' && typeof path[3] === 'number' && branchesChanged) {
      return { error: 'invalid', field: path[3] }
    }
  }
  return { ops }
}
