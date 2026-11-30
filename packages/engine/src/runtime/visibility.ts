import type { ExprValue } from '../stdlib/types.js'

export function effectiveVisibility(own: ExprValue, container: ExprValue): boolean {
  return own === true && container === true
}

export function effectiveValue(value: ExprValue, visible: ExprValue, enabled: ExprValue): ExprValue {
  return visible === true && enabled === true ? value : null
}
