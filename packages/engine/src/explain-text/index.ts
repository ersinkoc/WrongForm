import { resolveText } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import type { ComparisonOperator, Expression, LogicalOperator } from '../expr/ast.js'

const comparisons = {
  en: {
    '==': (value: string) => `equals ${value}`,
    '!=': (value: string) => `does not equal ${value}`,
    '<': (value: string) => `is less than ${value}`,
    '<=': (value: string) => `is at most ${value}`,
    '>': (value: string) => `is greater than ${value}`,
    '>=': (value: string) => `is at least ${value}`,
    in: (value: string) => `contains ${value}`,
    'not in': (value: string) => `does not contain ${value}`,
  },
  tr: {
    '==': (value: string) => `${value} değerine eşit`,
    '!=': (value: string) => `${value} değerine eşit değil`,
    '<': (value: string) => `${value} değerinden küçük`,
    '<=': (value: string) => `en fazla ${value}`,
    '>': (value: string) => `${value} değerinden büyük`,
    '>=': (value: string) => `en az ${value}`,
    in: (value: string) => `${value} değerini içeriyor`,
    'not in': (value: string) => `${value} değerini içermiyor`,
  },
} satisfies Record<string, Record<ComparisonOperator, (value: string) => string>>

const conditions = {
  en: { truth: 'Always true', falsity: 'Always false', and: 'and', or: 'or', isFilled: 'is filled', isEmpty: 'is empty', not: (text: string) => `not (${text})`, oneOf: (text: string) => `is one of ${text}`, noneOf: (text: string) => `matches none of ${text}` },
  tr: { truth: 'Her zaman doğru', falsity: 'Her zaman yanlış', and: 've', or: 'veya', isFilled: 'dolu', isEmpty: 'boş', not: (text: string) => `(${text}) koşulunun tersi`, oneOf: (text: string) => `${text} değerlerinden biri`, noneOf: (text: string) => `${text} değerlerinden hiçbiriyle eşleşmiyor` },
}

type Language = keyof typeof conditions

function fieldNames(schema: FormSchema, locale: string) {
  const names = new Map<string, string>()
  const used = new Map<string, number>()
  const visited = new Set<string>()
  const roots = schema.pages.flatMap(page => page.children)
  for (const id of roots) {
    if (visited.has(id)) continue
    visited.add(id)
    const node = schema.nodes[id]
    if (node?.kind === 'section') roots.push(...node.children)
    if (node?.kind !== 'field' && node?.kind !== 'repeat') continue
    const label = node.label && resolveText(node.label, locale, schema.settings.defaultLocale).trim() || node.key
    names.set(node.key, label)
    used.set(label, (used.get(label) ?? 0) + 1)
  }
  return (key: string) => {
    const name = names.get(key) ?? key
    return (used.get(name) ?? 0) > 1 ? `“${name}” (${key})` : `“${name}”`
  }
}

type Scalar = string | number | boolean

function literalValue(expression: Expression): Scalar | undefined {
  if (expression.kind === 'unary' && expression.op === '-' && expression.operand.kind === 'literal'
    && typeof expression.operand.value === 'number') return -expression.operand.value
  if (expression.kind === 'literal' && expression.value !== null) return expression.value
}

function scalar(value: Scalar, language: Language): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') return language === 'tr' ? String(value).replace('.', ',') : String(value)
  return language === 'tr' ? (value ? 'doğru' : 'yanlış') : String(value)
}

export function readScalarMembership(expression: Expression) {
  if (expression.kind !== 'binary' || (expression.op !== 'in' && expression.op !== 'not in') ||
    expression.left.kind !== 'ref' || expression.right.kind !== 'list' || expression.right.items.length > 12) return
  const values = expression.right.items.map(literalValue)
  if (values.length && values.every(value => value !== undefined)) {
    return { field: expression.left.name, included: expression.op === 'in', values }
  }
}

/** Explains a condition without evaluating it. Unsupported ASTs return no explanation. */
export function explainExpression(ast: Expression, schema: FormSchema, locale: string): string | undefined {
  const primary = locale.toLowerCase().split('-')[0]
  const language = primary === 'tr' ? 'tr' : 'en'
  const words = conditions[language]
  const name = fieldNames(schema, schema.settings.locales.find(item => item.toLowerCase() === locale.toLowerCase()) ?? primary ?? locale)

  function render(expression: Expression, group?: LogicalOperator): string | undefined {
    switch (expression.kind) {
      case 'literal':
        return typeof expression.value === 'boolean' ? (expression.value ? words.truth : words.falsity) : undefined
      case 'logical': {
        const left = render(expression.left, expression.op)
        const right = render(expression.right, expression.op)
        if (left === undefined || right === undefined) return
        const text = `${left} ${words[expression.op]} ${right}`
        return group && group !== expression.op ? `(${text})` : text
      }
      case 'unary': {
        if (expression.op !== 'not') return
        const operand = render(expression.operand)
        if (operand !== undefined) return words.not(operand)
        return
      }
      case 'binary': {
        const { op, left, right } = expression
        if (op === 'in' || op === 'not in') {
          const membership = readScalarMembership(expression)
          if (membership) {
            const options = membership.values.map(value => scalar(value, language)).join(', ')
            return `${name(membership.field)} ${membership.included ? words.oneOf(options) : words.noneOf(options)}`
          }
          if (left.kind === 'literal' && typeof left.value === 'string' && right.kind === 'ref') {
            return `${name(right.name)} ${comparisons[language][op](JSON.stringify(left.value))}`
          }
        } else if (op === '==' || op === '!=' || op === '<' || op === '<=' || op === '>' || op === '>=') {
          const value = literalValue(right)
          if (left.kind === 'ref' && value !== undefined) return `${name(left.name)} ${comparisons[language][op](scalar(value, language))}`
        }
        return
      }
      case 'call': {
        const [argument] = expression.args
        if (expression.args.length === 1 && argument?.kind === 'ref' && (expression.name === 'isEmpty' || expression.name === 'isFilled')) {
          return `${name(argument.name)} ${words[expression.name]}`
        }
        return
      }
      default:
        return
    }
  }

  const text = render(ast)
  if (text !== undefined) return `${text}.`
}
