import type { Text } from '@wrongform/plugin-sdk/client'

/** The text in the form language, else in English, else in any language that has one. */
export function localizedText(text: Text, locale: string): string {
  return (Object.hasOwn(text, locale) ? text[locale] : undefined) || text.en || Object.values(text).find(value => value.trim()) || ''
}
