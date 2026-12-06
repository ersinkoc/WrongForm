import { evaluateExpression, EvaluationBudget, parseExpression } from '@wrongform/plugin-sdk'
import type { EvaluationScope, ExprFunctionDef, Expression, ExprRecord, ExprValue } from '@wrongform/plugin-sdk'
import type { DesignedBlock, DesignedTemplate } from './model.js'

const maxExpandedBlocks = 2_000

type DetailBlock = Exclude<DesignedBlock, { readonly type: 'columns' | 'conditional' | 'repeat' }>
export type ExpandedPrintBlock =
  | { readonly kind: 'block'; readonly block: DetailBlock; readonly scope: EvaluationScope }
  | { readonly kind: 'columns'; readonly widthsPct: readonly number[]; readonly columns: readonly ExpandedPrintBlock[][] }

interface ExpandedTemplate {
  readonly header: readonly ExpandedPrintBlock[]
  readonly footer: readonly ExpandedPrintBlock[]
  readonly body: readonly ExpandedPrintBlock[]
  readonly firstPageHeader?: readonly ExpandedPrintBlock[]
}

interface PrintEvaluatorInput extends EvaluationScope {
  readonly locale: string
  readonly functions: ReadonlyMap<string, ExprFunctionDef>
}

function isRecord(value: ExprValue | undefined): value is ExprRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function repeatRows(scope: EvaluationScope, key: string): readonly ExprValue[] {
  const current = scope.context.item
  const source = isRecord(current) && Object.hasOwn(current, key) ? current : scope.values
  const rows = Object.hasOwn(source, key) ? source[key] : undefined
  return Array.isArray(rows) ? rows : []
}

export function createDesignedTemplateEvaluator({ values, context, locale, functions }: PrintEvaluatorInput) {
  const rootScope: EvaluationScope = { values, context }
  const budget = new EvaluationBudget()
  const compiled = new Map<string, Expression>()

  function evaluate(source: string, scope = rootScope): ExprValue {
    let expression = compiled.get(source)
    if (!expression) {
      const result = parseExpression(source)
      if (!result.success) throw new SyntaxError('Invalid print expression')
      expression = result.data
      compiled.set(source, expression)
    }
    const result = evaluateExpression(expression, { ...scope, locale, functions, budget })
    if (budget.exhausted) throw new RangeError('Print expression evaluation exceeds the limit')
    return result.value
  }

  function* repeatScopes(key: string, scope = rootScope): IterableIterator<EvaluationScope> {
    for (const [index, item] of repeatRows(scope, key).entries()) {
      if (!budget.spend()) throw new RangeError('Print expression evaluation exceeds the limit')
      if (!isRecord(item)) continue
      yield { values: scope.values, context: { ...scope.context, item, index, parent: scope.context.item ?? null } }
    }
  }

  function expand(template: DesignedTemplate): ExpandedTemplate {
    let visited = 0
    function expandBlocks(blocks: readonly DesignedBlock[], scope: EvaluationScope): ExpandedPrintBlock[] {
      const expanded: ExpandedPrintBlock[] = []
      for (const block of blocks) {
        if (++visited > maxExpandedBlocks) throw new RangeError('Print block expansion exceeds the limit')
        switch (block.type) {
          case 'conditional':
            if (evaluate(block.when, scope) === true) expanded.push(...expandBlocks(block.children, scope))
            break
          case 'repeat':
            if (block.children.length) {
              for (const row of repeatScopes(block.source.repeatKey, scope)) expanded.push(...expandBlocks(block.children, row))
            }
            break
          case 'columns':
            expanded.push({ kind: 'columns', widthsPct: block.widthsPct, columns: block.columns.map(group => expandBlocks(group, scope)) })
            break
          default:
            expanded.push({ kind: 'block', block, scope })
        }
      }
      return expanded
    }

    return {
      header: expandBlocks(template.header, rootScope),
      footer: expandBlocks(template.footer, rootScope),
      body: expandBlocks(template.body, rootScope),
      ...(template.firstPageHeader && { firstPageHeader: expandBlocks(template.firstPageHeader, rootScope) }),
    }
  }

  return { evaluate, expand, repeatScopes }
}
