import { afterAll, beforeAll, expect, test } from 'vitest'
import { themeAttributes } from './theme.js'
import tokens from './tokens.css?inline'

const stylesheet = new CSSStyleSheet()

beforeAll(() => {
  stylesheet.replaceSync(tokens)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet]
})

afterAll(() => {
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== stylesheet)
})

function scope(options?: Parameters<typeof themeAttributes>[0]): HTMLDivElement {
  const attributes = themeAttributes(options)
  const element = document.createElement('div')
  element.dataset.wfTheme = attributes['data-wf-theme']
  for (const [property, value] of Object.entries(attributes.style)) element.style.setProperty(property, value)
  return element
}

test('applies light, dark and system palettes with no token leakage between tenant scopes', () => {
  const light = scope({ mode: 'light', colors: { light: { primary: '#345678' } } })
  const nested = scope({ mode: 'light' })
  const dark = scope({ mode: 'dark', colors: { dark: { primary: '#fedcba' } } })
  const system = scope()
  light.dir = 'rtl'
  light.append(nested)
  document.body.append(light, dark, system)
  try {
    expect(getComputedStyle(light).getPropertyValue('--wf-color-primary').trim()).toBe('#345678')
    expect(getComputedStyle(nested).getPropertyValue('--wf-color-primary').trim()).toBe('#1e40af')
    expect(getComputedStyle(dark).getPropertyValue('--wf-color-primary').trim()).toBe('#fedcba')
    expect(getComputedStyle(light).direction).toBe('rtl')
    expect(getComputedStyle(light).colorScheme).toBe('light')
    expect(getComputedStyle(dark).colorScheme).toBe('dark')
    const darkPreference = matchMedia('(prefers-color-scheme: dark)').matches
    expect(getComputedStyle(system).colorScheme).toBe(darkPreference ? 'dark' : 'light')
  } finally {
    light.remove()
    dark.remove()
    system.remove()
  }
})
