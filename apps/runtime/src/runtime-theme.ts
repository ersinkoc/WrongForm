import { v } from '@oxog/vld'
import { installScopedThemeCss, themeAttributes, themeOptionsSchema } from '@wrongform/ui'
import type { ThemeOptions } from '@wrongform/ui'

const layoutOptions = v.object({
  maxWidth: v.number().int().positive().exactOptional(),
  align: v.enum(['center', 'left']).exactOptional(),
  background: v.object({ kind: v.string(), value: v.string() }).exactOptional(),
})

function themeOption<Key extends keyof ThemeOptions>(name: Key, value: unknown): ThemeOptions[Key] {
  return themeOptionsSchema.safeParse({ [name]: value }).data?.[name]
}

function themeOptions(theme: Readonly<Record<string, unknown>>) {
  const branding = themeOption('colors', { light: {
    ...(typeof theme.primary === 'string' && { primary: theme.primary }),
    ...(typeof theme.primaryContrast === 'string' && { primaryContrast: theme.primaryContrast }),
  } })?.light
  const palettes = themeOption('colors', theme.colors)
  const legacy = themeOption('colors', { light: theme.colors })?.light
  const layout = layoutOptions.safeParse(theme.layout).data
  const background = layout?.background?.kind === 'color'
    ? themeOption('colors', { light: { background: layout.background.value } })?.light : undefined
  const mode = themeOption('mode', theme.mode)
  const font = themeOption('font', theme.font)
  const radius = themeOption('radius', theme.radius)
  const density = themeOption('density', theme.density)
  return {
    layout,
    appearance: themeAttributes({
      colors: { ...palettes, light: { ...branding, ...legacy, ...palettes?.light, ...background } },
      ...(mode && { mode }), ...(font && { font }), ...(radius && { radius }), ...(density && { density }),
    }),
  }
}

export function installRuntimeTheme(theme: Readonly<Record<string, unknown>>, root: HTMLElement = document.documentElement): () => void {
  const { appearance, layout } = themeOptions(theme)
  const attributes = [
    ['data-wf-theme', appearance['data-wf-theme']],
    ['data-wf-form-align', layout?.align === 'left' ? 'start' : 'center'],
  ] as const
  const variables = Object.entries({
    ...appearance.style,
    ...(layout?.maxWidth && { '--wf-respondent-max-width': layout.maxWidth + 'px' }),
  }).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  const previousAttributes = attributes.map(([name, value]) => {
    const before = root.getAttribute(name)
    root.setAttribute(name, value)
    return [name, before] as const
  })
  const previousVariables = variables.map(([name, value]) => {
    const before = root.style.getPropertyValue(name)
    const priority = root.style.getPropertyPriority(name)
    root.style.setProperty(name, value)
    return [name, before, priority] as const
  })
  const removeCss = typeof theme.customCss === 'string' && theme.customCss
    ? installScopedThemeCss(theme.customCss, root.ownerDocument) : undefined
  return () => {
    removeCss?.()
    for (const [name, value] of previousAttributes) {
      if (value === null) root.removeAttribute(name)
      else root.setAttribute(name, value)
    }
    for (const [name, value, priority] of previousVariables) root.style.setProperty(name, value, priority)
  }
}
