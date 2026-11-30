import { v } from '@oxog/vld'
import type { CSSProperties } from 'react'

const color = v.string().regex(/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i)
const palette = v.strictObject({
  primary: color.exactOptional(),
  primaryContrast: color.exactOptional(),
  background: color.exactOptional(),
  surface: color.exactOptional(),
  text: color.exactOptional(),
  muted: color.exactOptional(),
  danger: color.exactOptional(),
  success: color.exactOptional(),
})

export const themeOptionsSchema = v.strictObject({
  mode: v.enum(['light', 'dark', 'system']).exactOptional(),
  colors: v.strictObject({ light: palette.exactOptional(), dark: palette.exactOptional() }).exactOptional(),
  font: v.strictObject({
    family: v.enum(['system', 'inter', 'serif']).exactOptional(),
    baseSize: v.union([v.literal(14), v.literal(15), v.literal(16), v.literal(17), v.literal(18)]).exactOptional(),
  }).exactOptional(),
  radius: v.enum(['none', 'sm', 'md', 'lg', 'full']).exactOptional(),
  density: v.enum(['compact', 'comfortable']).exactOptional(),
})

export type ThemeOptions = v.infer<typeof themeOptionsSchema>
type ThemeStyle = CSSProperties & Partial<Record<`--wf-tenant-${string}`, string>>

export interface ThemeAttributes {
  readonly 'data-wf-theme': 'light' | 'dark' | 'system'
  readonly style: ThemeStyle
}

const families = {
  system: 'system-ui, sans-serif',
  inter: 'Inter, system-ui, sans-serif',
  serif: 'ui-serif, Georgia, serif',
} as const
const radii = { none: '0', sm: '0.25rem', md: '0.5rem', lg: '0.75rem', full: '9999px' } as const
const controlSizes = { compact: '2rem', comfortable: '2.5rem' } as const

export function themeAttributes(options: unknown = {}): ThemeAttributes {
  const { mode, colors, font, radius, density } = themeOptionsSchema.parse(options)
  const style: ThemeStyle = {}
  for (const scheme of ['light', 'dark'] as const) {
    const overrides = colors?.[scheme]
    if (!overrides) continue
    for (const [name, value] of Object.entries(overrides)) {
      const token = name === 'primaryContrast' ? 'primary-contrast' : name
      if (value !== undefined) style[`--wf-tenant-${scheme}-${token}`] = value
    }
  }
  if (font?.family !== undefined) style['--wf-tenant-font-family'] = families[font.family]
  if (font?.baseSize !== undefined) style['--wf-tenant-font-size-base'] = `${font.baseSize / 16}rem`
  if (radius !== undefined) style['--wf-tenant-radius'] = radii[radius]
  if (density !== undefined) style['--wf-tenant-control-size'] = controlSizes[density]
  return { 'data-wf-theme': mode ?? 'system', style }
}
