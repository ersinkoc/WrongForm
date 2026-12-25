import { formattingLocale } from '@wrongform/plugin-sdk/client'

export function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([formattingLocale(locale)], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}
