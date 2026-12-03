import { expect, test } from 'vitest'
import { sanitizeThemeCss } from './css-sanitizer.js'

test('scopes each selector while preserving strings, nested functions and responsive regions', () => {
  const result = sanitizeThemeCss(`
    /* A rule for each group */
    :scope, button, [data-tag="a,b"]::after { content: "; }"; color: rgb(20 30 40); }
    @media (width >= 40rem) { :is(input, select) { margin-inline: clamp(1rem, 3vw, 2rem); } }
  `)
  expect(result).toMatchObject({ success: true })
  if (!result.success) return
  expect(result.css).toContain('.wf-form, .wf-form button, .wf-form [data-tag="a,b"]::after')
  expect(result.css).toContain('content: "; }"')
  expect(result.css).toContain('@media (width >= 40rem)')
  expect(result.css).toContain('.wf-form :is(input, select)')
  expect(result.css).toContain('margin-inline: clamp(1rem, 3vw, 2rem)')
})

test('keeps form-local raster assets and familiar style values', () => {
  const css = '.mark { background-image: url("data:image/png;base64,AAAA"); position: sticky !important; color: var(--accent, #123456); }'
  const result = sanitizeThemeCss(css)
  expect(result).toMatchObject({ success: true })
  if (!result.success) return
  expect(result.css).toContain('url("data:image/png;base64,AAAA")')
  expect(result.css).toContain('position: sticky !important')
})

test.each([
  ['+ .outside {color: red}', 'unsafe_selector'],
  ['~ .outside {color: red}', 'unsafe_selector'],
  ['|| .outside {color: red}', 'unsafe_selector'],
  [':scope + .outside {color: red}', 'unsafe_selector'],
  ['button { & + a {color: red} }', 'invalid_syntax'],
  ['@import "https://example.test/foreign.css";', 'unsafe_rule'],
  ['@font-face { font-family: x; src: url("https://example.test/font"); }', 'unsafe_rule'],
  ['.logo { background-image: URL(https://example.test/image); }', 'unsafe_value'],
  ['.logo { background-image: image-set("https://example.test/image" 1x); }', 'unsafe_value'],
  ['.logo { background-image: src("https://example.test/image"); }', 'unsafe_value'],
  ['.logo { background-image: url("data:image/svg+xml;base64,AAAA"); }', 'unsafe_value'],
  ['.logo { width: expression(10); }', 'unsafe_value'],
  ['.logo { behavior: none; }', 'unsafe_value'],
  ['.logo { -moz-binding: none; }', 'unsafe_value'],
  ['.logo { position: FIXED !important; }', 'unsafe_value'],
  ['.logo { position: var(--position); }', 'unsafe_value'],
  ['.logo { background-image: u\\72l(https://example.test/image); }', 'unsafe_value'],
  ['.logo { content: "</StYlE>"; }', 'unsafe_value'],
  ['.logo { content: "a\0b"; }', 'unsafe_value'],
  ['.logo { color: rgb(20 30 40; }', 'invalid_syntax'],
  ['.logo { color: red; ', 'invalid_syntax'],
  ['/* unterminated', 'invalid_syntax'],
])('rejects unsafe or invalid CSS with a location (%s)', (source, code) => {
  expect(sanitizeThemeCss(source)).toEqual({ success: false, issue: { code, offset: expect.any(Number) } })
})

test('measures the limit in UTF-8 bytes and allows a blank custom stylesheet', () => {
  expect(sanitizeThemeCss('   ')).toEqual({ success: true, css: '' })
  expect(sanitizeThemeCss('/*' + '界'.repeat(7_000) + '*/')).toEqual({ success: false, issue: { code: 'too_large', offset: 0 } })
})
