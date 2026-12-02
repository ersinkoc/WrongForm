import { expect, test } from 'vitest'
import { wfxTokens } from './wfx-syntax.js'

test('marks WFX tokens and preserves code, whitespace and literal markup', () => {
  const source = `not isEmpty($session.verified.email)\n  and '<caption>&' != "true"\n`
  const tokens = wfxTokens(source)
  expect(tokens.map(token => token.value).join('')).toBe(source)
  expect(tokens).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'keyword', value: 'not' }),
    expect.objectContaining({ type: 'keyword', value: 'and' }),
    expect.objectContaining({ type: 'function', value: 'isEmpty' }),
    expect.objectContaining({ type: 'meta', value: '$session' }),
    expect.objectContaining({ type: 'operator', value: '!=' }),
    expect.objectContaining({ type: 'string', value: "'<caption>&'" }),
  ]))
})
