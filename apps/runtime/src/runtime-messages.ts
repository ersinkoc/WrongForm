import { createI18n, icuPlugin } from '@oxog/i18n'
import { formMessages } from '@wrongform/renderer'
import type { FormViewProps } from '@wrongform/renderer'

const runtimeMessages = {
  en: {
    'form.unsupportedField': 'This field is currently unavailable.',
    'form.missingParts': 'Some fields could not be loaded.',
    'wizard.progress': 'Form progress',
    'wizard.step': 'Step {step}',
    'wizard.position': 'Step {step} of {total}',
    'wizard.next': 'Continue',
    'wizard.back': 'Back',
    'wizard.answers': 'Review answers',
    'wizard.summary': 'Review your answers',
    'wizard.return': 'Back to form',
    'wizard.invalid': 'Check the highlighted answers to continue.',
    'wizard.stalled': 'The next step could not be opened.',
    'wizard.empty': 'There are no steps to complete.',
  },
  tr: {
    'form.unsupportedField': 'Bu alan şu anda gösterilemiyor.',
    'form.missingParts': 'Bazı alanlar yüklenemedi.',
    'wizard.progress': 'Form ilerlemesi',
    'wizard.step': '{step}. adım',
    'wizard.position': '{step} / {total}. adım',
    'wizard.next': 'İleri',
    'wizard.back': 'Geri',
    'wizard.answers': 'Yanıtları gözden geçir',
    'wizard.summary': 'Yanıtlarınızı gözden geçirin',
    'wizard.return': 'Forma dön',
    'wizard.invalid': 'Devam etmek için işaretli yanıtları kontrol edin.',
    'wizard.stalled': 'Sonraki adım açılamadı.',
    'wizard.empty': 'Doldurulacak adım bulunmuyor.',
  },
}

export function createRuntimeTranslation(
  locale: string,
  plugin: ReadonlyMap<string, ReadonlyMap<string, string>>,
  overrides: Readonly<Record<string, string>>,
): FormViewProps['t'] {
  const language = locale.split('-')[0]?.toLowerCase() === 'tr' ? 'tr' : 'en'
  const base = locale.split('-')[0] ?? locale
  const messages: Record<string, Record<string, string>> = {
    en: { ...formMessages.en, ...runtimeMessages.en },
    [locale]: { ...formMessages[language], ...runtimeMessages[language], ...Object.fromEntries(plugin.get(base) ?? []),
      ...Object.fromEntries(plugin.get(locale) ?? []), ...overrides },
  }
  const i18n = createI18n({ locale, fallbackLocale: 'en', messages, plugins: [icuPlugin] })
  return (key, params) => i18n.t(key, Object.fromEntries(Object.entries(params ?? {}).flatMap(([name, value]) =>
    typeof value === 'string' || typeof value === 'number' ? [[name, value] as const] : [])))
}
