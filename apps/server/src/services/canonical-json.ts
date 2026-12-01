import { createHash } from 'node:crypto'

export function canonicalJsonHash(value: object): string {
  const json = JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return item
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  })
  return createHash('sha256').update(json).digest('hex')
}
