import { expect, test } from 'vitest'
import { satisfiesVersionRange, versionRangeSchema, versionSchema } from './versions.js'

test.each([
  ['1.2.3+pkg.9', '1.2.3+pkg.2', true],
  ['1.2.4', '= 1.2.3', false],
  ['1.2.0', '^1.2', true],
  ['2.0.0', '^1.2', false],
  ['0.2.9', '^0.2.3', true],
  ['0.3.0', '^0.2.3', false],
  ['0.0.4', '^0.0.3', false],
  ['0.0.5', '^0.0.x', true],
  ['0.1.0', '^0.0.x', false],
  ['0.9.9', '^0', true],
  ['1.0.0', '^0', false],
  ['2.3.9', '~2.3.4', true],
  ['2.4.0', '~2.3.4', false],
  ['2.9.0', '~2', true],
  ['1.2.0', '1.2.X', true],
  ['1.2.99', '<=1.2', true],
  ['1.2.99', '>1.2', false],
  ['1.3.0', '>1.2', true],
  ['1.2.0', '<1.2', false],
  ['1.1.9', '<1.2', true],
  ['1.2.0', '>=1.2', true],
  ['1.3.0', '>=1.2.0 <1.3.0 || v2.x', false],
  ['2.3.0', '>=1.2.0 <1.3.0 || v2.x', true],
  ['2.3.99', '1.2 - 2.3', true],
  ['2.4.0', '1.2 - 2.3', false],
  ['2.3.4', '1.2.3 - 2.3.4', true],
  ['1.0.0-rc.10', '>=1.0.0-rc.2 <1.0.0', true],
  ['1.0.0-rc.2', '>=1.0.0-rc.10', false],
  ['1.0.0-rc.1.1', '>1.0.0-rc.1', true],
  ['1.0.0-rc.b', '>1.0.0-rc.1', true],
  ['1.0.0-beta', '>1.0.0-rc', false],
  ['1.0.0', '>1.0.0-rc', true],
  ['1.2.4-alpha', '^1.2.3-alpha', false],
  ['1.2.3-alpha', '*', false],
  ['3.0.0', '*', true],
  ['3.0.0', '<*', false],
  ['3.0.0', '> *', false],
  ['3.0.0', '<=*', true],
  ['3.0.0', '* - *', true],
  ['2.0.0', '1.2 - *', true],
  ['0.2.0', '* - 2', true],
  ['9007199254740993.0.0', '>9007199254740992.0.0', true],
] as const)('%s against %s is %s', (version, range, matched) => {
  expect(versionRangeSchema.safeParse(range).success).toBe(true)
  expect(satisfiesVersionRange(version, range)).toBe(matched)
})

test.each(['', '1.2 || ', 'latest', '> =1.2.3', '1.x.2', '1.x.1-rc', '01.2.3', '1.2.3-alpha.01'])(
  'rejects invalid range %j', range => {
    expect(versionRangeSchema.safeParse(range).success).toBe(false)
    expect(satisfiesVersionRange('1.2.3', range)).toBe(false)
  },
)

test.each(['1.2', 'v1.2.3', '1.0.0-01', '1.0.0\n', 'not a version'])(
  'rejects invalid exact version %j', version => {
    expect(versionSchema.safeParse(version).success).toBe(false)
    expect(satisfiesVersionRange(version, '*')).toBe(false)
  },
)
