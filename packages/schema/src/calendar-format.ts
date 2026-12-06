export function formattingLocale(locale: string): string {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? 'en'
  } catch {
    return 'en'
  }
}

export function calendarDateFormatter(locale: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat([formattingLocale(locale), 'en'], {
    timeZone: 'UTC', calendar: 'gregory', dateStyle: 'medium',
  })
}
