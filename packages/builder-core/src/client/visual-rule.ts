import { analyzeForm, parseExpression, parseExpressionWithGroups, printExpression } from '@wrongform/engine'
import type { EngineRegistry, Expression } from '@wrongform/engine'
import { explainExpression, readScalarMembership } from '@wrongform/engine/explain-text'
import { choicePropsSchema, newId } from '@wrongform/schema'
import type { AiRuleProposal, FieldNode, FormSchema, NodeId, Option } from '@wrongform/schema'
import type { Op, Transaction } from '../ops/types.js'
import { nodesInScope } from './scope.js'

export const equalityOperators = ['==', '!='] as const
export const membershipOperators = ['in', 'not in'] as const
const orderingOperators = ['<', '<=', '>', '>='] as const
export const emptyOperators = ['isEmpty', 'isFilled'] as const
export const comparisonOperators = [...equalityOperators, ...orderingOperators] as const
type Comparison = typeof comparisonOperators[number]
type Membership = typeof membershipOperators[number]
type EmptyCheck = typeof emptyOperators[number]
type Scalar = string | number | boolean

export type VisualRule =
  | { readonly field: string; readonly operator: EmptyCheck }
  | { readonly field: string; readonly operator: Comparison; readonly value: Scalar }
  | { readonly field: string; readonly operator: Membership; readonly value: string }

export interface VisualRuleGroup {
  readonly operator: 'and' | 'or'
  readonly rules: readonly [VisualRuleTree, VisualRuleTree, ...VisualRuleTree[]]
}

export type VisualRuleTree = (VisualRule | VisualRuleGroup) & { readonly negated?: true }

export interface RuleField {
  readonly node: FieldNode
  readonly type: 'string' | 'number' | 'boolean' | 'list'
  readonly options?: readonly Option[]
}

function scalarLiteral(value: Expression): Scalar | undefined {
  if (value.kind === 'literal' && value.value !== null) return value.value
  if (value.kind === 'unary' && value.op === '-' && value.operand.kind === 'literal'
    && typeof value.operand.value === 'number') return -value.operand.value
}

function readCondition(ast: Expression): VisualRule | undefined {
  if (ast.kind === 'call' && ast.args.length === 1 && ast.args[0]?.kind === 'ref') {
    const operator = emptyOperators.find(item => item === ast.name)
    if (operator) return { field: ast.args[0].name, operator }
  }
  if (ast.kind === 'binary' && ast.right.kind === 'ref'
    && ast.left.kind === 'literal' && typeof ast.left.value === 'string') {
    const operator = membershipOperators.find(item => item === ast.op)
    if (operator) return { field: ast.right.name, operator, value: ast.left.value }
  }
  if (ast.kind === 'binary' && ast.left.kind === 'ref') {
    const operator = comparisonOperators.find(item => item === ast.op)
    const value = scalarLiteral(ast.right)
    if (operator && value !== undefined) return { field: ast.left.name, operator, value }
  }
}

export function explainRuleSource(source: string, schema: FormSchema, locale: string): string | undefined {
  const parsed = parseExpression(source)
  if (parsed.success) return explainExpression(parsed.data, schema, locale)
}

export function readVisualRule(source: string): VisualRule | undefined {
  const parsed = parseExpression(source)
  return parsed.success ? readCondition(parsed.data) : undefined
}

function readScalarGroup(ast: Expression, depth: number): VisualRuleTree | undefined {
  const membership = readScalarMembership(ast)
  if (!membership) return
  const { field, included, values } = membership
  const conditions = values.map((value): VisualRule => ({ field, operator: included ? '==' : '!=', value }))
  const [first, second, ...rest] = conditions
  if (!first || !second) return first
  if (depth < 2) return { operator: included ? 'or' : 'and', rules: [first, second, ...rest] }
}

function readTree(expression: Expression, depth: number, groups: ReadonlySet<Expression>): VisualRuleTree | undefined {
  const inversion = expression.kind === 'unary' && expression.op === 'not'
  const ast = inversion ? expression.operand : expression
  const leaf = readCondition(ast)
  const rule = leaf ?? readScalarGroup(ast, depth) ?? (ast.kind === 'logical' && depth < 2 ? readGroup(ast, depth, groups) : undefined)
  if (rule) return inversion ? { ...rule, negated: true } : rule
}

function readGroup(root: Extract<Expression, { kind: 'logical' }>, depth: number, groups: ReadonlySet<Expression>): VisualRuleGroup | undefined {
  const { op: operator } = root
  const tail: VisualRuleTree[] = []
  let current: Expression = root
  while (current.kind === 'logical' && current.op === operator) {
    const rule = readTree(current.right, depth + 1, groups)
    if (!rule) return
    tail.push(rule)
    current = current.left
    if (groups.has(current)) break
  }
  const first = readTree(current, depth + 1, groups)
  const [second, ...rest] = tail.reverse()
  if (first && second) return { operator, rules: [first, second, ...rest] }
}

export function readVisualRuleTree(source: string): VisualRuleTree | undefined {
  const parsed = parseExpressionWithGroups(source)
  if (parsed.success) return readTree(parsed.data.expression, 0, parsed.data.groups)
}

function conditionAst(rule: VisualRule): Expression {
  const ref = { kind: 'ref', name: rule.field } as const
  if (!('value' in rule)) return { kind: 'call', name: rule.operator, args: [ref] }
  const { value } = rule
  const literal: Expression = typeof value === 'number' && value < 0
    ? { kind: 'unary', op: '-', operand: { kind: 'literal', value: -value } }
    : { kind: 'literal', value }
  const operands = rule.operator === 'in' || rule.operator === 'not in' ? { left: literal, right: ref } : { left: ref, right: literal }
  return { kind: 'binary', op: rule.operator, ...operands }
}

export function printVisualRule(rule: VisualRule): string {
  return printExpression(conditionAst(rule))
}

function formatTree(rule: VisualRuleTree, nested: boolean): string {
  const group = 'rules' in rule
  const source = group ? rule.rules.map(child => formatTree(child, true)).join(` ${rule.operator} `) : printVisualRule(rule)
  const body = group && (nested || rule.negated) ? `(${source})` : source
  return rule.negated ? `not ${body}` : body
}

export function printVisualRuleTree(rule: VisualRuleTree): string {
  return formatTree(rule, false)
}

export function ruleFields(schema: FormSchema, target: NodeId | undefined, registry: Pick<EngineRegistry, 'fields'>): readonly RuleField[] | null {
  const scope = Array.from(nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children)))
  if (target !== undefined && !scope.some(node => node.id === target && node.kind === 'field')) return null
  return scope.flatMap((node): RuleField[] => {
    if (node.kind !== 'field' || node.id === target) return []
    const definition = registry.fields.get(node.type)
    if (definition?.version !== undefined && definition.version !== node.typeVersion) return []
    const type = definition?.exprType
    if (typeof type === 'object' && type.kind === 'list' && type.item === 'string') {
      const options = staticChoiceOptions(node.props)
      return options ? [{ node, type: 'list', options }] : []
    }
    if (type !== 'string' && type !== 'number' && type !== 'boolean') return []
    const options = type === 'string' ? staticChoiceOptions(node.props) : undefined
    return [{ node, type, ...(options && { options }) }]
  })
}

function staticChoiceOptions(props: FieldNode['props']): readonly Option[] | undefined {
  if (props.options === undefined || props.allowOther === true) return
  const parsed = choicePropsSchema.safeParse({ options: props.options, optionsSource: props.optionsSource })
  if (!parsed.success) return
  const { options, optionsSource } = parsed.data
  if (!options?.length || (optionsSource && optionsSource.kind !== 'static')) return
  const keys = new Set(options.map(option => option.value))
  if (keys.size === options.length && !keys.has('')) return options
}

export type RuleSetting = 'visible' | 'required' | 'enabled' | 'readonly'
/** Rules the field panel edits. Print visibility is stored with the print settings. */
export type FieldRuleSetting = RuleSetting | 'printHidden'
export type RuleError = 'cycle' | 'invalid'

export function ruleSyntaxIssue(source: string) {
  const parsed = parseExpression(source)
  return parsed.success ? undefined : parsed.error[0]
}

export function readRuleConstant(value: boolean | string | undefined): boolean | undefined {
  if (typeof value !== 'string') return value
  const parsed = parseExpression(value)
  if (parsed.success && parsed.data.kind === 'literal' && typeof parsed.data.value === 'boolean') return parsed.data.value
}

export function ruleStorageValue(setting: FieldRuleSetting, value: string | boolean): string | boolean {
  return typeof value === 'boolean' && (setting === 'visible' || setting === 'enabled') ? String(value) : value
}

export function fieldRuleOp(nodeId: NodeId, setting: FieldRuleSetting, value: string | boolean): Op {
  return { kind: 'node.set', nodeId, path: setting === 'printHidden' ? ['print', 'hidden'] : ['logic', setting],
    value: ruleStorageValue(setting, value) }
}

export function createAiRuleTransaction(nodeId: NodeId, setting: RuleSetting, proposal: AiRuleProposal, label: string): Transaction {
  return { txId: newId('tx'), baseRev: proposal.rev, source: 'ai', label,
    ops: [{ opId: newId('op'), op: { kind: 'node.set', nodeId, path: ['logic', setting], value: proposal.expression } }],
  }
}

export function validateFieldRule(
  schema: FormSchema, target: NodeId, setting: FieldRuleSetting, value: string | boolean, registry: EngineRegistry,
): RuleError | null {
  const node = schema.nodes[target]
  if (!node) return 'invalid'
  const stored = ruleStorageValue(setting, value)
  const changed: typeof node = setting === 'printHidden' ? { ...node, print: { ...node.print, hidden: stored } }
    : { ...node, logic: { ...node.logic, [setting]: stored } }
  const result = analyzeForm({ ...schema, nodes: { ...schema.nodes, [target]: changed } }, registry)
  if (result.success) return null
  return result.error.some(issue => issue.code === 'expr.cycle') ? 'cycle' : 'invalid'
}

export function validateValueExpression(schema: FormSchema, target: NodeId, value: string, registry: EngineRegistry): RuleError | null {
  const node = schema.nodes[target]
  if (node?.kind !== 'field') return 'invalid'
  const logic = { ...node.logic, value }
  const result = analyzeForm({ ...schema, nodes: { ...schema.nodes, [target]: { ...node, logic } } }, registry)
  if (result.success) return null
  if (result.error.some(issue => issue.code === 'expr.cycle')) return 'cycle'
  const invalid = result.error.some(({ path, severity }) => severity === 'error'
    && path[0] === 'nodes' && path[1] === target && path[2] === 'logic' && path[3] === 'value')
  return invalid ? 'invalid' : null
}

export function invalidFieldExpression(schema: FormSchema, target: NodeId, props: FieldNode['props'], registry: EngineRegistry): string | undefined {
  const node = schema.nodes[target]
  if (!node) return
  const definition = registry.fields.get(node.type)
  const options = [...Object.keys(definition?.expressions ?? {}).map(key => key.split('.')[0] ?? key), ...(definition?.textTemplates ?? [])]
  if (node.kind === 'repeat') options.push('count', 'itemLabel', 'addLabel')
  if (node.kind === 'field') options.push('optionsSource', 'optionsFilter')
  const changed = options.filter(key => props[key] !== node.props[key])
  if (!changed.length) return
  const analysis = analyzeForm({ ...schema, nodes: { ...schema.nodes, [target]: { ...node, props } } }, registry)
  if (analysis.success) return
  for (const { path } of analysis.error) {
    if (path[0] === 'nodes' && path[1] === target && path[2] === 'props'
      && typeof path[3] === 'string' && changed.includes(path[3])) return path[3]
  }
}

export function validPrintLabel(schema: FormSchema, target: NodeId, locale: string, value: string, registry: EngineRegistry): boolean {
  const node = schema.nodes[target]
  if (!node) return false
  if (!value) return true
  const print = { ...node.print, label: { ...node.print?.label, [locale]: value } }
  const result = analyzeForm({ ...schema, nodes: { ...schema.nodes, [target]: { ...node, print } } }, registry)
  return result.success || !result.error.some(({ path, severity }) => severity === 'error'
    && path[0] === 'nodes' && path[1] === target && path[2] === 'print' && path[3] === 'label' && path[4] === locale)
}
