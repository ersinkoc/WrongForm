import { randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'

const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const documentVerificationCode = v.string().regex(/^[0-9A-HJKMNP-TV-Z]{10}$/u)

export function createDocumentVerificationCode(): string {
  return Array.from(randomBytes(10), byte => alphabet.charAt(byte & 31)).join('')
}
