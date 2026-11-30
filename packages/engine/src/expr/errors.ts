export const MAX_EXPRESSION_LENGTH = 2_000
export const MAX_EXPRESSION_DEPTH = 32

export interface ExpressionIssue {
  code: 'expr.syntax' | 'expr.too_long' | 'expr.too_deep'
  message: string
  start: number
  end: number
}

export interface Span {
  start: number
  end: number
}

export function syntaxIssue(message: string, { start, end }: Span): ExpressionIssue {
  return { code: 'expr.syntax', message, start, end }
}

export function depthIssue({ start, end }: Span): ExpressionIssue {
  return { code: 'expr.too_deep', message: `Expression depth exceeds ${MAX_EXPRESSION_DEPTH}.`, start, end }
}
