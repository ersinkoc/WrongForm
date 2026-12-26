import { createI18n, icuPlugin } from '@oxog/i18n'
import { useTranslation } from '@oxog/i18n-react'
import { formMessages } from '@wrongform/renderer'
import adminEn from '../locales/en.json'
import adminTr from '../locales/tr.json'

const en = { ...adminEn, ...formMessages.en }
const tr = { ...adminTr, ...formMessages.tr }

export type Message = keyof typeof en
export type Language = 'en' | 'tr'
const translations: Record<Language, Record<Message, string>> = { en, tr }
const storageKey = 'wrongform.language'

export function languageOf(locale: string): Language { return locale.toLowerCase().split('-')[0] === 'tr' ? 'tr' : 'en' }

export function storedLanguage(): Language | undefined {
  try {
    const stored = localStorage.getItem(storageKey)
    return stored === 'en' || stored === 'tr' ? stored : undefined
  } catch { return undefined }
}

export function rememberLanguage(locale: Language): void {
  try { localStorage.setItem(storageKey, locale) } catch { /* Language still changes for this document. */ }
}

export function createAdminI18n(locale = storedLanguage() ?? languageOf(navigator.language)) {
  return createI18n({ locale, fallbackLocale: 'en', messages: translations, plugins: [icuPlugin] })
}

const systemRoles = new Map<string, Message>([['owner', 'roles.owner'], ['admin', 'roles.admin'], ['editor', 'roles.editor'],
  ['reviewer', 'roles.reviewer'], ['viewer', 'roles.viewer']])

/** System roles store an English name. Show it in the reader's language and leave custom names unchanged. */
export function roleName({ key, name }: { readonly key: string; readonly name: string }, locale: string): string {
  const message = systemRoles.get(key)
  return message && name === en[message] ? translations[languageOf(locale)][message] : name
}

export function useMessages() { return useTranslation<typeof en>() }
