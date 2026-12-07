import { choiceSourceSchema, defineBuilder, expressionChildren, formattingLocale, optionSchema, parseExpression, resolveText, textSchema } from '@wrongform/plugin-sdk/client'
import type { BuilderContext, BuilderLintDef, ContributionIssue, Expression, FieldNode, FormSchema } from '@wrongform/plugin-sdk/client'

function* fieldsByPage(schema: FormSchema, collectableOnly = false): Generator<FieldNode[]> {
  for (const page of schema.pages) {
    if (collectableOnly && constant(page.visible, false)) continue
    const fields: FieldNode[] = []
    const pending = page.children.toReversed()
    const visited = new Set<FieldNode['id']>()
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (visited.has(id)) continue
      visited.add(id)
      const node = schema.nodes[id]
      if (!node || collectableOnly && (constant(node.logic?.visible, false) || constant(node.logic?.enabled, false))) continue
      if (node.kind === 'field') fields.push(node)
      if (node.kind === 'section' || node.kind === 'repeat') {
        for (const child of node.children.toReversed()) pending.push(child)
      }
    }
    yield fields
  }
}

function fieldLabel(field: FieldNode, locale: string) {
  return field.label ? resolveText(field.label, locale, locale).trim() : ''
}

function constant(source: string | boolean | undefined, target: boolean): boolean {
  if (typeof source !== 'string') return source === target
  const parsed = parseExpression(source)
  return parsed.success && parsed.data.kind === 'literal' && parsed.data.value === target
}

function hasOneChoice({ type, props }: FieldNode): boolean {
  if (type !== 'core-fields/select' || props.allowOther !== undefined && props.allowOther !== false || props.optionsFilter !== undefined) return false
  if (props.optionsSource !== undefined && choiceSourceSchema.safeParse(props.optionsSource).data?.kind !== 'static') return false
  if (!Array.isArray(props.options) || props.options.length !== 1) return false
  return Boolean(optionSchema.safeParse(props.options[0]).data?.value.trim())
}

function hasConsentText(field: FieldNode, locale: string): boolean {
  if (field.type !== 'core-fields/checkbox' || constant(field.logic?.readonly, true)) return false
  const text = textSchema.safeParse(field.props.text)
  return text.success && Boolean(text.data[locale]?.trim())
}

function hasUnroundedArithmetic(expression: Expression): boolean {
  if (expression.kind === 'call' && (expression.name === 'round' || expression.name === 'money')) return false
  if (expression.kind === 'binary' && (expression.op === '*' || expression.op === '/')) return true
  return expressionChildren(expression).some(hasUnroundedArithmetic)
}

const checks: readonly BuilderLintDef[] = [
  { name: 'missing-label', run(schema) {
    const issues: ContributionIssue[] = []
    for (const fields of fieldsByPage(schema)) {
      for (const field of fields) {
        if (field.type === 'core-fields/hidden' || fieldLabel(field, schema.settings.defaultLocale)) continue
        issues.push({ code: 'core-lints.missing-label', path: ['nodes', field.id, 'label'],
          message: { en: 'Add a label for this field.', tr: 'Bu alana bir etiket ekleyin.' } })
      }
    }
    return issues
  } },
  { name: 'duplicate-label', run(schema) {
    const issues: ContributionIssue[] = []
    const locale = formattingLocale(schema.settings.defaultLocale)
    for (const fields of fieldsByPage(schema)) {
      const labels = new Set<string>()
      for (const field of fields) {
        if (field.type === 'core-fields/hidden') continue
        const label = fieldLabel(field, schema.settings.defaultLocale).normalize().replace(/\s+/gu, ' ').toLocaleLowerCase(locale)
        if (!label) continue
        if (labels.has(label)) issues.push({ code: 'core-lints.duplicate-label', path: ['nodes', field.id, 'label'],
          message: { en: 'Use a distinct label for each field on this page.', tr: 'Bu sayfadaki her alan için farklı bir etiket kullanın.' } })
        labels.add(label)
      }
    }
    return issues
  } },
  { name: 'long-page', run(schema) {
    const recommended = 30
    return Array.from(fieldsByPage(schema)).flatMap((fields, index) => {
      const count = fields.filter(field => field.type !== 'core-fields/hidden').length
      if (count <= recommended) return []
      return [{ code: 'core-lints.long-page', path: ['pages', index], params: { count, recommended },
        message: { en: 'Split this page into smaller sections or steps.', tr: 'Bu sayfayı daha küçük bölümlere veya adımlara ayırın.' } }]
    })
  } },
  { name: 'hidden-required', run(schema) {
    const issues: ContributionIssue[] = []
    for (const fields of fieldsByPage(schema)) {
      for (const field of fields) {
        if (!constant(field.logic?.visible, false) || !constant(field.logic?.required, true)) continue
        issues.push({ code: 'core-lints.hidden-required', path: ['nodes', field.id, 'logic'],
          message: { en: 'This required field is always hidden. Review its conditions.', tr: 'Bu zorunlu alan her zaman gizli. Koşullarını gözden geçirin.' } })
      }
    }
    return issues
  } },
  { name: 'single-select-option', run(schema) {
    const issues: ContributionIssue[] = []
    for (const fields of fieldsByPage(schema)) {
      for (const field of fields) {
        if (!hasOneChoice(field)) continue
        issues.push({ code: 'core-lints.single-select-option', path: ['nodes', field.id, 'props', 'options'],
          message: { en: 'Add another choice or use a field that offers a meaningful response.', tr: 'Bir seçenek daha ekleyin veya yanıt sahibine anlamlı bir seçim sunan alan kullanın.' } })
      }
    }
    return issues
  } },
  { name: 'missing-consent', run(schema, context) {
    const fields = Array.from(fieldsByPage(schema, true)).flat()
    const sensitive = fields.find(field => field.sensitive || context?.isPii(field.type, field.typeVersion))
    if (!sensitive || fields.some(field => hasConsentText(field, schema.settings.defaultLocale))) return []
    return [{ code: 'core-lints.missing-consent', path: ['nodes', sensitive.id],
      message: { en: 'Review how this form explains and asks for consent to collect personal data.',
        tr: 'Formun kişisel veri toplama amacını nasıl açıkladığını ve onayı nasıl aldığını gözden geçirin.' } }]
  } },
  { name: 'unrounded-money', run(schema) {
    const issues: ContributionIssue[] = []
    for (const fields of fieldsByPage(schema)) {
      for (const field of fields) {
        const money = field.type === 'core-fields/money' || field.type === 'core-fields/computed' && field.props.display === 'money'
        if (!money || !field.logic?.value) continue
        const formula = parseExpression(field.logic.value)
        if (!formula.success || !hasUnroundedArithmetic(formula.data)) continue
        issues.push({ code: 'core-lints.unrounded-money', path: ['nodes', field.id, 'logic', 'value'],
          message: { en: 'Set the rounding precision for this money calculation.',
            tr: 'Bu para hesabı için yuvarlama hassasiyetini belirtin.' } })
      }
    }
    return issues
  } },
]

export default defineBuilder((ctx: Pick<BuilderContext, 'builderLints'>) => {
  for (const definition of checks) ctx.builderLints.register(definition)
})
