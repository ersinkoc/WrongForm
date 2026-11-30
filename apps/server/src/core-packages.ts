const ids = ['audit', 'auth-magic-link', 'auth-password', 'auth-totp', 'core-functions'] as const

export function firstPartyCorePackages(): ReadonlyMap<string, string> {
  return new Map(ids.map(id => [id, `@wrongform/plugin-${id}`]))
}
