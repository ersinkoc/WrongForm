const rtlScripts = new Set(['Adlm', 'Arab', 'Hebr', 'Mand', 'Nkoo', 'Rohg', 'Samr', 'Syrc', 'Thaa'])

type TextDirection = 'ltr' | 'rtl'
type LocaleWithTextInfo = Intl.Locale & { getTextInfo?: () => { direction: TextDirection } }

export function localeDirection(locale: string): TextDirection {
  try {
    const parsed: LocaleWithTextInfo = new Intl.Locale(locale)
    const script = parsed.maximize().script
    return script && rtlScripts.has(script) ? 'rtl' : parsed.getTextInfo?.().direction ?? 'ltr'
  } catch { return 'ltr' }
}
