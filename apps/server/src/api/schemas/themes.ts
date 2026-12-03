import { v } from '@oxog/vld'
import { themeImageIdSchema, themeTokensSchema } from '@wrongform/kernel'

export const themeIdSchema = v.string().min(1).max(128)
const themeName = v.string().trim().min(1).max(120)
const css = v.string().max(20 * 1024)
const date = v.iso.datetime({ offset: true })

export const createThemeSchema = v.strictObject({
  name: themeName, tokens: themeTokensSchema, customCss: css.nullable(),
})
export const patchThemeSchema = v.strictObject({
  name: themeName.exactOptional(), tokens: themeTokensSchema.exactOptional(),
  customCss: css.nullable().exactOptional(), archived: v.literal(false).exactOptional(),
  logoFileId: themeImageIdSchema.nullable().exactOptional(),
})
export const themeSummarySchema = v.strictObject({
  id: themeIdSchema, name: v.string(), archivedAt: date.nullable(), updatedAt: date,
})
export const themeSchema = themeSummarySchema.extend({
  tokens: v.record(v.json<unknown>()), customCss: v.string().nullable(), logoFileId: v.string().nullable(), createdAt: date,
})
export const themesPageSchema = v.strictObject({ items: v.array(themeSummarySchema), nextCursor: v.string().nullable() })
export const formThemeOptionSchema = themeSummarySchema.pick({ id: true, name: true })
export const selectedFormThemeSchema = formThemeOptionSchema.extend({ archived: v.boolean() })
export const formThemeOptionsPageSchema = v.strictObject({
  items: v.array(formThemeOptionSchema), nextCursor: v.string().nullable(), selected: selectedFormThemeSchema.nullable(),
})
export const validateThemeCssSchema = v.strictObject({ css })
export const scopedThemeCssSchema = v.strictObject({ css: v.string() })
