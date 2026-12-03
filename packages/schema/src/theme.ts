import { v } from '@oxog/vld'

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
export const themeTokensSchema = v.strictObject({
  ...themeOptionsSchema.shape,
  layout: v.strictObject({
    maxWidth: v.number().int().min(320).max(1440).exactOptional(),
    align: v.enum(['center', 'left']).exactOptional(),
    background: v.strictObject({ kind: v.literal('color'), value: color }).exactOptional(),
  }).exactOptional(),
})

export type ThemeTokens = v.infer<typeof themeTokensSchema>
