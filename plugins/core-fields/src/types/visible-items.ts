import { v } from '@oxog/vld'

export const visibleRule = v.string().min(1).max(2_000).meta({ 'x-wrongform-ui': 'expression' }).exactOptional()

/** Keys of the items that a rule hides. */
export function hiddenValues(list: string, items: readonly { readonly value: string; readonly visible?: string | undefined }[],
  expressionProps: Readonly<Record<string, unknown>> | undefined): ReadonlySet<string> {
  const shown = new Set(visibleItems(list, items, expressionProps))
  return new Set(items.filter(item => !shown.has(item)).map(item => item.value))
}

/** Items without a rule are always shown. A rule that has no result hides its item, like any other visibility rule. */
export function visibleItems<Item extends { readonly visible?: string | undefined }>(list: string, items: readonly Item[],
  expressionProps: Readonly<Record<string, unknown>> | undefined): Item[] {
  return items.filter((item, index) => item.visible === undefined || expressionProps?.[`${list}.${index}.visible`] === true)
}
