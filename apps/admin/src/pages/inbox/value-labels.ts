import type { FormSchema } from '@wrongform/sdk'

export function submissionValueLabels(schema: FormSchema, values: Readonly<Record<string, unknown>>, locale: string) {
  const labels = new Map<string, string>()
  const pending = schema.pages.flatMap(page => page.children).toReversed()
  const visited = new Set<string>()
  for (;;) {
    const id = pending.pop()
    if (!id) break
    if (visited.has(id)) continue
    visited.add(id)
    const node = schema.nodes[id]
    if (!node) continue
    if (node.kind === 'section') pending.push(...node.children.toReversed())
    if ('key' in node && Object.hasOwn(values, node.key)) labels.set(node.key, node.label?.[locale] ?? node.label?.[schema.settings.defaultLocale] ?? node.key)
  }
  for (const key of Object.keys(values)) if (!labels.has(key)) labels.set(key, key)
  return labels
}
