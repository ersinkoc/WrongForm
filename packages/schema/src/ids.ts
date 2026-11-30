// Web Crypto is available in the supported Node and browser runtimes.
declare const crypto: { getRandomValues(bytes: Uint8Array): Uint8Array }

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function newId<const Prefix extends string>(prefix: Prefix): `${Prefix}_${string}` {
  let timestamp = Date.now()
  let time = ''
  for (let position = 0; position < 10; position++) {
    time = ALPHABET.charAt(timestamp % 32) + time
    timestamp = Math.floor(timestamp / 32)
  }

  let random = ''
  let buffer = 0
  let bits = 0
  for (const byte of crypto.getRandomValues(new Uint8Array(10))) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      random += ALPHABET.charAt((buffer >>> bits) & 31)
    }
  }
  return `${prefix}_${time}${random}`
}
