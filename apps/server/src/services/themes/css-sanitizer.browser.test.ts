import { expect, test } from 'vitest'
import { sanitizeThemeCss } from './css-sanitizer.js'

test('applies scoped theme rules in Chromium and leaves surrounding controls alone', () => {
  const inside = document.createElement('button')
  const outside = document.createElement('button')
  const scope = document.createElement('div')
  scope.className = 'wf-form'
  inside.className = outside.className = 'theme-example'
  scope.append(inside)
  document.body.append(scope, outside)
  const previous = document.adoptedStyleSheets
  const result = sanitizeThemeCss(`
    :scope { --theme-test-color: rgb(12 34 56); }
    @media (min-width: 0px) { :is(button, input).theme-example { color: var(--theme-test-color); } }
  `)
  try {
    expect(result.success).toBe(true)
    if (!result.success) return
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(result.css)
    document.adoptedStyleSheets = [...previous, sheet]
    expect(getComputedStyle(inside).color).toBe('rgb(12, 34, 56)')
    expect(getComputedStyle(outside).color).not.toBe('rgb(12, 34, 56)')
    expect(getComputedStyle(outside).getPropertyValue('--theme-test-color')).toBe('')
  } finally {
    document.adoptedStyleSheets = previous
    scope.remove()
    outside.remove()
  }
})
