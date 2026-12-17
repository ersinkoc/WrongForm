export function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function normalizeVatId(value: unknown): string {
  return normalizeText(value).replace(/^de/iu, 'DE')
}

export function isTaxId(input: unknown): boolean {
  const value = normalizeText(input)
  if (!/^[1-9][0-9]{10}$/u.test(value)) return false

  let product = 10
  for (const digit of value.slice(0, 10)) {
    const sum = (Number(digit) + product) % 10 || 10
    product = 2 * sum % 11
  }
  return Number(value[10]) === (11 - product) % 10
}

export function isVatId(value: unknown): boolean {
  return /^DE[0-9]{9}$/u.test(normalizeVatId(value))
}

export const postalCodePattern = '^[0-9]{5}$'
const postalCode = new RegExp(postalCodePattern, 'u')

export function isPostalCode(value: unknown): boolean {
  return postalCode.test(normalizeText(value))
}
