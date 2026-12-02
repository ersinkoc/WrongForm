const ids = ['audit', 'auth-magic-link', 'auth-password', 'auth-totp', 'core-fields', 'core-functions', 'locale-en', 'notify-smtp'] as const

export function firstPartyCorePackages(): ReadonlyMap<string, string> {
  return new Map(ids.map(id => [id, `@wrongform/plugin-${id}`]))
}
