import { v } from '@oxog/vld'
import type { ThemeTokens } from '@wrongform/schema'

const date = v.iso.datetime({ offset: true })
const choice = v.strictObject({ id: v.string(), name: v.string() })
const summary = choice.extend({ archivedAt: date.nullable(), updatedAt: date })
export const themeRecord = summary.extend({
  tokens: v.record(v.json<unknown>()), customCss: v.string().nullable(), logoFileId: v.string().nullable(), createdAt: date,
})
export const themePage = v.strictObject({ items: v.array(summary), nextCursor: v.string().nullable() })
export const formThemeOptions = v.strictObject({
  items: v.array(choice), nextCursor: v.string().nullable(),
  selected: choice.extend({ archived: v.boolean() }).nullable(),
})
export const scopedThemeCss = v.strictObject({ css: v.string() })

export type FormThemeOptions = v.infer<typeof formThemeOptions>
export type ThemeRecord = v.infer<typeof themeRecord>
export type ThemeSummary = v.infer<typeof summary>

export interface ThemeInput {
  readonly name: string
  readonly tokens: ThemeTokens
  readonly customCss: string | null
}

export type ThemeUpdate = Partial<ThemeInput> & { readonly archived?: false; readonly logoFileId?: string | null }
