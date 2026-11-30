import { expect, test } from 'vitest'
import { themeAttributes } from './theme.js'

test('turns source theme settings into scoped CSS variables', () => {
  expect(themeAttributes()).toEqual({ 'data-wf-theme': 'system', style: {} })
  expect(themeAttributes({
    mode: 'dark',
    colors: { light: { primary: '#246', primaryContrast: '#fff' }, dark: { primary: '#e5a264' } },
    font: { family: 'serif', baseSize: 18 }, radius: 'full', density: 'compact',
  })).toEqual({
    'data-wf-theme': 'dark',
    style: {
      '--wf-tenant-light-primary': '#246',
      '--wf-tenant-light-primary-contrast': '#fff',
      '--wf-tenant-dark-primary': '#e5a264',
      '--wf-tenant-font-family': 'ui-serif, Georgia, serif',
      '--wf-tenant-font-size-base': '1.125rem',
      '--wf-tenant-radius': '9999px',
      '--wf-tenant-control-size': '2rem',
    },
  })
})

test.each([
  { mode: 'auto' },
  { colors: { light: { primary: 'url(https://example.test)' } } },
  { colors: { light: { border: '#000' } } },
  { font: { family: 'url(https://example.test)' } },
  { font: { baseSize: 12 } },
  { style: 'outline: none' },
])('rejects unsupported theme values %j', options => {
  expect(() => themeAttributes(options)).toThrow()
})
