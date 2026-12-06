import { evaluateExpression, EvaluationBudget, parseExpression } from '@wrongform/plugin-sdk'
import type { EvaluationScope, ExprFunctionDef, Expression, ExprValue } from '@wrongform/plugin-sdk'
import type { OverlayBinding } from './model.js'

export interface OverlayBindingInput extends EvaluationScope {
  readonly locale: string
  readonly functions: ReadonlyMap<string, ExprFunctionDef>
  readonly display: (key: string) => string | null | undefined
  readonly verificationUrl?: string
  readonly budget?: EvaluationBudget
}

export type ResolvedOverlayBinding =
  | { readonly kind: 'text' | 'qr'; readonly value: string }
  | { readonly kind: 'mark'; readonly mark: 'x' | 'check' | 'fill' }
  | { readonly kind: 'image'; readonly key: string }

function scalar(value: ExprValue | undefined) {
  switch (typeof value) {
    case 'string': return value
    case 'number': return Number.isFinite(value) ? String(value) : undefined
    case 'boolean': return String(value)
    default: return undefined
  }
}

function format(value: string | undefined, modifier: string | undefined, locale: string) {
  if (value === undefined) return
  switch (modifier) {
    case 'upper': return value.toLocaleUpperCase(locale)
    case 'digits': return value.normalize('NFKC').replace(/[^\p{Nd}]+/gu, '')
    case 'date:dd.MM.yyyy': {
      const date = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])(?:T|$)/u.exec(value)
      if (!date) return
      const day = value.slice(0, 10)
      const validDay = new Date(`${day}T00:00:00.000Z`)
      if (Number.isFinite(validDay.getTime()) && validDay.toISOString().startsWith(day)) return `${date[3]}.${date[2]}.${date[1]}`
      return undefined
    }
  }
}

function visibleText(kind: 'text' | 'qr', value: string | undefined): ResolvedOverlayBinding | undefined {
  return value?.trim() ? { kind, value } : undefined
}

export function overlayBindingResolver({ values, context, locale, functions, display, verificationUrl, budget = new EvaluationBudget() }: OverlayBindingInput) {
  const expressions = new Map<string, Expression>()
  function evaluate(source: string) {
    let expression = expressions.get(source)
    if (!expression) {
      const parsed = parseExpression(source)
      if (!parsed.success) throw new SyntaxError('Invalid PDF overlay expression')
      expression = parsed.data
      expressions.set(source, expression)
    }
    const result = evaluateExpression(expression, { values, context, locale, functions, budget })
    if (budget.exhausted) throw new RangeError('PDF overlay expression evaluation exceeds the limit')
    return result.value
  }
  const field = (key: string) => Object.hasOwn(values, key) ? values[key] : undefined
  return (binding: OverlayBinding): ResolvedOverlayBinding | undefined => {
    switch (binding.kind) {
      case 'field': {
        const value = field(binding.key)
        if (value == null) return
        const text = display(binding.key)
        if (text === null) return
        const raw = scalar(value)
        return visibleText('text', format(raw, binding.format, locale) ?? text ?? raw)
      }
      case 'expr': return visibleText('text', scalar(evaluate(binding.expr)))
      case 'check': return field(binding.key) === binding.equals ? { kind: 'mark', mark: binding.mark } : undefined
      case 'image': return field(binding.key) == null ? undefined : { kind: 'image', key: binding.key }
      case 'qr': {
        const value = binding.content === 'verify' ? verificationUrl : evaluate(binding.content)
        return typeof value === 'string' ? visibleText('qr', value) : undefined
      }
    }
  }
}
