function weightedRemainder(value: string, offset: number): number {
  let total = 0
  for (let index = 0; index < 10; index++) {
    total += Number(value[index]) * ((index + offset) % 9 + 1)
  }
  return total % 11
}

export function normalizeIsikukood(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseIsikukood(input: unknown): { birthDate: string; sex: 'male' | 'female' } | null {
  const value = normalizeIsikukood(input)
  if (!/^[1-6][0-9]{10}$/u.test(value)) return null

  const marker = Number(value[0])
  const year = 1800 + Math.floor((marker - 1) / 2) * 100 + Number(value.slice(1, 3))
  const month = Number(value.slice(3, 5))
  const day = Number(value.slice(5, 7))
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null

  const first = weightedRemainder(value, 0)
  const remainder = first === 10 ? weightedRemainder(value, 2) : first
  if (Number(value[10]) !== (remainder === 10 ? 0 : remainder)) return null

  return { birthDate: date.toISOString().slice(0, 10), sex: marker % 2 === 0 ? 'female' : 'male' }
}
