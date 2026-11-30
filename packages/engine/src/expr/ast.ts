export interface Literal {
  kind: 'literal'
  value: string | number | boolean | null
}

export interface List {
  kind: 'list'
  items: Expression[]
}

export interface Ref {
  kind: 'ref'
  name: string
}

export interface ContextRef {
  kind: 'contextRef'
  name: string
}

export interface Member {
  kind: 'member'
  object: Expression
  property: string
}

export interface Index {
  kind: 'index'
  object: Expression
  index: Expression
}

export interface Unary {
  kind: 'unary'
  op: '-' | 'not'
  operand: Expression
}

export type ComparisonOperator = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'in' | 'not in'
export type BinaryOperator = ComparisonOperator | '+' | '-' | '*' | '/' | '%'
export type LogicalOperator = 'and' | 'or'
export type InfixOperator = BinaryOperator | LogicalOperator

export interface Binary {
  kind: 'binary'
  op: BinaryOperator
  left: Expression
  right: Expression
}

export interface Logical {
  kind: 'logical'
  op: LogicalOperator
  left: Expression
  right: Expression
}

export interface Ternary {
  kind: 'ternary'
  condition: Expression
  consequent: Expression
  alternate: Expression
}

export interface Call {
  kind: 'call'
  name: string
  args: Expression[]
}

export type Expression = Literal | List | Ref | ContextRef | Member | Index | Unary | Binary | Logical | Ternary | Call

export const TERNARY_PRECEDENCE = 1
export const NOT_PRECEDENCE = 4
export const COMPARISON_PRECEDENCE = 5
export const NEGATION_PRECEDENCE = 8
export const POSTFIX_PRECEDENCE = 9

export const INFIX_PRECEDENCE: Readonly<Record<InfixOperator, number>> = Object.freeze({
  or: 2, and: 3,
  '==': COMPARISON_PRECEDENCE, '!=': COMPARISON_PRECEDENCE,
  '<': COMPARISON_PRECEDENCE, '<=': COMPARISON_PRECEDENCE,
  '>': COMPARISON_PRECEDENCE, '>=': COMPARISON_PRECEDENCE,
  in: COMPARISON_PRECEDENCE, 'not in': COMPARISON_PRECEDENCE,
  '+': 6, '-': 6,
  '*': 7, '/': 7, '%': 7,
})

export function isInfixOperator(value: string): value is InfixOperator {
  return Object.hasOwn(INFIX_PRECEDENCE, value)
}

export function expressionChildren(expression: Expression): readonly Expression[] {
  switch (expression.kind) {
    case 'literal':
    case 'ref':
    case 'contextRef':
      return []
    case 'list':
      return expression.items
    case 'call':
      return expression.args
    case 'member':
      return [expression.object]
    case 'index':
      return [expression.object, expression.index]
    case 'unary':
      return [expression.operand]
    case 'binary':
    case 'logical':
      return [expression.left, expression.right]
    case 'ternary':
      return [expression.condition, expression.consequent, expression.alternate]
  }
}
