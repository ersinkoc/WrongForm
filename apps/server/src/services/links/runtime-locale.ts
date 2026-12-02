interface RuntimeLocaleOptions {
  readonly locales: readonly string[]
  readonly defaultLocale: string
  readonly requested: string | null
  readonly acceptLanguage: string | null
}

function matchLocale(locales: readonly string[], value: string): string | undefined {
  const language = value.toLowerCase()
  const base = language.split('-')[0]
  return locales.find(locale => locale.toLowerCase() === language)
    ?? locales.find(locale => locale.toLowerCase().split('-')[0] === base)
}

export function selectRuntimeLocale({ locales, defaultLocale, requested, acceptLanguage }: RuntimeLocaleOptions): string {
  const explicit = requested && matchLocale(locales, requested)
  if (explicit) return explicit
  const preferences = (acceptLanguage ?? '').split(',').map(range => {
    const [language = '', ...parameters] = range.trim().split(';')
    const quality = parameters.map(parameter => parameter.trim()).find(parameter => parameter.startsWith('q='))
    return { language: language.trim(), quality: quality === undefined ? 1 : Number(quality.slice(2)) }
  }).filter(({ language, quality }) => language !== '' && quality > 0 && quality <= 1)
    .sort((a, b) => b.quality - a.quality)
  for (const { language } of preferences) {
    const matched = matchLocale(locales, language)
    if (matched) return matched
  }
  return defaultLocale
}
