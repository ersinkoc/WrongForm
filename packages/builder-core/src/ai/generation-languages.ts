import { forEachFormText, hasLocale } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import { MAX_DRAFT_OPS } from '../client/draft-protocol.js'
import { apply } from '../ops/apply.js'
import type { NodeRegistry, Op } from '../ops/types.js'

export function includeGeneratedLanguages(schema: FormSchema, ops: readonly Op[], registry: NodeRegistry) {
  const locales = [...schema.settings.locales]
  const additions: Op[] = []
  forEachFormText(schema, (text, [root]) => {
    if (root !== 'pages' && root !== 'nodes') return
    for (const [locale, translation] of Object.entries(text)) {
      if (!translation.trim() || hasLocale(locales, locale)) continue
      locales.push(locale)
      additions.push({ kind: 'form.locale.add', locale })
    }
  })
  if (ops.length + additions.length > MAX_DRAFT_OPS) return

  let preview = schema
  for (const op of additions) {
    const result = apply(preview, op, registry)
    if (!result.success) return
    preview = result.data.schema
  }
  return { preview, ops: [...ops, ...additions] }
}
