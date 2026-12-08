import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { KeyObject } from 'node:crypto'

export const aesGcmFormat = 1
export const aesGcmKeySize = 32
const nonceSize = 12
const tagSize = 16
const headerSize = 1 + nonceSize + tagSize
const tagOffset = 1 + nonceSize
const algorithm = 'aes-256-gcm'

export function isAesGcmCiphertext(value: Uint8Array, plaintextSize?: number): boolean {
  return value[0] === aesGcmFormat && (plaintextSize === undefined ? value.length >= headerSize : value.length === headerSize + plaintextSize)
}

export function encryptAesGcm(key: KeyObject, associatedData: Uint8Array, value: Uint8Array): Buffer {
  const nonce = randomBytes(nonceSize)
  const cipher = createCipheriv(algorithm, key, nonce, { authTagLength: tagSize })
  cipher.setAAD(associatedData)
  const body = cipher.update(value)
  const tail = cipher.final()
  return Buffer.concat([Buffer.of(aesGcmFormat), nonce, cipher.getAuthTag(), body, tail])
}

export function decryptAesGcm(key: KeyObject, associatedData: Uint8Array, ciphertext: Uint8Array): Buffer {
  const nonce = ciphertext.subarray(1, tagOffset)
  const tag = ciphertext.subarray(tagOffset, headerSize)
  const decipher = createDecipheriv(algorithm, key, nonce, { authTagLength: tagSize })
  decipher.setAAD(associatedData)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext.subarray(headerSize)), decipher.final()])
}
