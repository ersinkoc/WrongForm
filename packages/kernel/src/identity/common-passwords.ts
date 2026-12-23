import { createHash } from 'node:crypto'
import { commonPasswordDigests } from './common-passwords.data.js'

const digestBytes = 8
let digests: ReadonlySet<string> | undefined

export const normalizePasswordForComparison = (value: string) => value.normalize('NFKC').trim().toLowerCase()

export function commonPasswordDigest(password: string): Buffer {
  return createHash('sha256').update(normalizePasswordForComparison(password)).digest().subarray(0, digestBytes)
}

export function isCommonPassword(password: string): boolean {
  if (!digests) {
    const data = Buffer.from(commonPasswordDigests, 'base64')
    digests = new Set(Array.from({ length: data.length / digestBytes }, (_, index) =>
      data.toString('hex', index * digestBytes, (index + 1) * digestBytes)))
  }
  return digests.has(commonPasswordDigest(password).toString('hex'))
}
