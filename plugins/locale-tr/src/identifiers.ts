import { v } from '@oxog/vld'

const tcknPattern = /^[1-9][0-9]{10}$/u
const vknPattern = /^[0-9]{10}$/u
const trIbanPattern = /^[Tt][Rr][0-9]{7}0[A-Za-z0-9]{16}$/u
const ibanSchema = v.iban()

export function normalizeIdentifier(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null
}

export function isValidTckn(value: unknown): boolean {
  const number = normalizeIdentifier(value)
  if (number === null || !tcknPattern.test(number)) return false
  let odd = 0
  let even = 0
  for (let index = 0; index < 9; index++) {
    const digit = Number(number[index])
    if (index % 2 === 0) odd += digit
    else even += digit
  }
  const tenth = ((7 * odd - even) % 10 + 10) % 10
  const eleventh = (odd + even + tenth) % 10
  return Number(number[9]) === tenth && Number(number[10]) === eleventh
}

export function isValidVkn(value: unknown): boolean {
  const number = normalizeIdentifier(value)
  if (number === null || !vknPattern.test(number)) return false
  let sum = 0
  for (let index = 0; index < 9; index++) {
    const position = 9 - index
    const shifted = (Number(number[index]) + position) % 10
    const weighted = (shifted * 2 ** position) % 9
    sum += weighted === 0 && shifted !== 0 ? 9 : weighted
  }
  return Number(number[9]) === (10 - sum % 10) % 10
}

export function isValidTrIban(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const compact = value.replace(/\s/gu, '')
  return trIbanPattern.test(compact) && ibanSchema.safeParse(compact.toUpperCase()).success
}
