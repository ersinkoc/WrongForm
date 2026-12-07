import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import {
  COMPARISON_PRECEDENCE, INFIX_PRECEDENCE, NOT_PRECEDENCE, TERNARY_PRECEDENCE, expressionChildren, isInfixOperator,
} from './ast.js'
import type { Expression, InfixOperator } from './ast.js'
import { MAX_EXPRESSION_DEPTH, depthIssue, syntaxIssue } from './errors.js'
import type { ExpressionIssue } from './errors.js'
import { lexExpression } from './lexer.js'
import type { Token } from './lexer.js'

class ParseFailure extends Error {
  constructor(readonly issue: ExpressionIssue) {
    super(issue.message)
  }
}

class Parser {
  #cursor = 0
  readonly #eof: Token

  readonly #tokens: readonly Token[]
  readonly #groups: Set<Expression> | undefined

  constructor(tokens: readonly Token[], length: number, groups?: Set<Expression>) {
    this.#tokens = tokens
    this.#groups = groups
    this.#eof = { kind: 'eof', start: length, end: length }
  }

  parse(): Expression {
    const expression = this.#expression(TERNARY_PRECEDENCE, 1)
    if (this.#peek().kind !== 'eof') this.#fail('Unexpected token after expression.')
    return expression
  }

  #peek(offset = 0): Token {
    return this.#tokens[this.#cursor + offset] ?? this.#eof
  }

  #fail(message: string, token = this.#peek()): never {
    throw new ParseFailure(syntaxIssue(message, token))
  }

  #take(kind: Token['kind']): boolean {
    if (this.#peek().kind !== kind) return false
    this.#cursor++
    return true
  }

  #expect(kind: Token['kind']): void {
    if (!this.#take(kind)) this.#fail(`Expected ${kind}.`)
  }

  #infix(): InfixOperator | undefined {
    const { kind } = this.#peek()
    if (kind === 'not' && this.#peek(1).kind === 'in') return 'not in'
    if (isInfixOperator(kind)) return kind
  }

  #expression(minPrecedence: number, depth: number): Expression {
    if (depth > MAX_EXPRESSION_DEPTH) throw new ParseFailure(depthIssue(this.#peek()))
    let left = this.#prefix(minPrecedence, depth)
    let compared = false
    for (let op = this.#infix(); op !== undefined; op = this.#infix()) {
      const precedence = INFIX_PRECEDENCE[op]
      if (precedence < minPrecedence) break
      if (precedence === COMPARISON_PRECEDENCE) {
        if (compared) this.#fail('Comparisons cannot be chained.')
        compared = true
      }
      this.#cursor += op === 'not in' ? 2 : 1
      const right = this.#expression(precedence + 1, depth + 1)
      left = op === 'and' || op === 'or'
        ? { kind: 'logical', op, left, right }
        : { kind: 'binary', op, left, right }
    }
    if (minPrecedence === TERNARY_PRECEDENCE && this.#take('?')) {
      const consequent = this.#expression(TERNARY_PRECEDENCE, depth + 1)
      this.#expect(':')
      const alternate = this.#expression(TERNARY_PRECEDENCE, depth + 1)
      return { kind: 'ternary', condition: left, consequent, alternate }
    }
    return left
  }

  #prefix(minPrecedence: number, depth: number): Expression {
    if (minPrecedence <= NOT_PRECEDENCE && (this.#take('not') || this.#take('!'))) {
      return { kind: 'unary', op: 'not', operand: this.#expression(NOT_PRECEDENCE, depth + 1) }
    }
    if (this.#take('-')) return { kind: 'unary', op: '-', operand: this.#postfix(depth) }
    return this.#postfix(depth)
  }

  #postfix(depth: number): Expression {
    let expression = this.#primary(depth)
    for (;;) {
      if (this.#take('.')) {
        expression = { kind: 'member', object: expression, property: this.#identifier() }
      } else if (this.#take('[')) {
        const index = this.#expression(TERNARY_PRECEDENCE, depth + 1)
        this.#expect(']')
        expression = { kind: 'index', object: expression, index }
      } else {
        return expression
      }
    }
  }

  #primary(depth: number): Expression {
    const token = this.#peek()
    switch (token.kind) {
      case 'literal':
        this.#cursor++
        return { kind: 'literal', value: token.value }
      case 'identifier':
        return this.#identifierOrCall(depth)
      case 'context':
        this.#cursor++
        return { kind: 'contextRef', name: token.value }
      case '(': {
        this.#cursor++
        const expression = this.#expression(TERNARY_PRECEDENCE, depth + 1)
        this.#expect(')')
        this.#groups?.add(expression)
        return expression
      }
      case '[':
        this.#cursor++
        return { kind: 'list', items: this.#arguments(']', depth) }
      default:
        return this.#fail('Expected an expression.')
    }
  }

  #identifier(): string {
    const token = this.#peek()
    if (token.kind !== 'identifier') return this.#fail('Expected an identifier.')
    this.#cursor++
    return token.value
  }

  #identifierOrCall(depth: number): Expression {
    const name = this.#identifier()
    const path = [name]
    while (this.#take('.')) path.push(this.#identifier())
    if (this.#take('(')) {
      return { kind: 'call', name: path.join('.'), args: this.#arguments(')', depth) }
    }
    let expression: Expression = { kind: 'ref', name }
    for (const property of path.slice(1)) expression = { kind: 'member', object: expression, property }
    return expression
  }

  #arguments(closer: ')' | ']', depth: number): Expression[] {
    const args: Expression[] = []
    if (this.#take(closer)) return args
    do {
      args.push(this.#expression(TERNARY_PRECEDENCE, depth + 1))
    } while (this.#take(','))
    this.#expect(closer)
    return args
  }
}

function parse(source: string, groups?: Set<Expression>): Result<Expression, ExpressionIssue[]> {
  const lexed = lexExpression(source)
  if (!lexed.success) return lexed
  try {
    const expression = new Parser(lexed.data, source.length, groups).parse()
    const pending = [{ expression, depth: 1 }]
    for (let entry = pending.pop(); entry; entry = pending.pop()) {
      if (entry.depth > MAX_EXPRESSION_DEPTH) return Err([depthIssue({ start: 0, end: source.length })])
      for (const child of expressionChildren(entry.expression)) {
        pending.push({ expression: child, depth: entry.depth + 1 })
      }
    }
    return Ok(expression)
  } catch (error) {
    if (error instanceof ParseFailure) return Err([error.issue])
    throw error
  }
}

export function parseExpression(source: string): Result<Expression, ExpressionIssue[]> {
  return parse(source)
}

export function parseExpressionWithGroups(source: string): Result<{
  readonly expression: Expression
  readonly groups: ReadonlySet<Expression>
}, ExpressionIssue[]> {
  const groups = new Set<Expression>()
  const parsed = parse(source, groups)
  return parsed.success ? Ok({ expression: parsed.data, groups }) : parsed
}
