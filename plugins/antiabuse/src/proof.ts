import type { FormProofChallenge, FormProofFactory, FormProofScope, PluginKvContext } from '@wrongform/plugin-sdk'

const challengeBytes = 16
const challengeLifetime = 120_000
const usedChallengeSeconds = 600
const challengePattern = /^[A-Za-z0-9_-]{22}$/u
const signaturePattern = /^[A-Za-z0-9_-]{43}$/u
const difficulty = { low: 16, high: 20 } as const

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
}

function decode(value: string) {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0))
}

export function createFormProof(key: Uint8Array, claim: PluginKvContext['setIfAbsent'],
  random: (size: number) => Uint8Array = size => crypto.getRandomValues(new Uint8Array(size))): ReturnType<FormProofFactory> {
  const secret = crypto.subtle.importKey('raw', new Uint8Array(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
  const encoder = new TextEncoder()
  function payload(scope: FormProofScope, data: Omit<FormProofChallenge, 'sig'>) {
    return encoder.encode(JSON.stringify([
      scope.tenantId, scope.linkId, scope.versionId, data.challenge, data.difficulty, data.expiresAt,
    ]))
  }
  return {
    async issue(scope, now) {
      const data = { challenge: encode(random(challengeBytes)), difficulty: difficulty[scope.level],
        expiresAt: new Date(now.getTime() + challengeLifetime).toISOString() }
      const signature = await crypto.subtle.sign('HMAC', await secret, payload(scope, data))
      return { ...data, sig: encode(new Uint8Array(signature)) }
    },
    async verify(scope, solution, now) {
      const expires = Date.parse(solution.expiresAt)
      const time = now.getTime()
      if (!Number.isFinite(expires) || !Number.isFinite(time) || expires <= time || expires > time + challengeLifetime
        || solution.difficulty !== difficulty[scope.level] || !challengePattern.test(solution.challenge) || !signaturePattern.test(solution.sig)
        || !Number.isInteger(solution.nonce) || solution.nonce < 0 || solution.nonce > 0xffff_ffff) return false
      const signature = decode(solution.sig)
      if (signature.byteLength !== 32 || encode(signature) !== solution.sig
        || !await crypto.subtle.verify('HMAC', await secret, signature, payload(scope, solution))) return false
      const challenge = decode(solution.challenge)
      if (challenge.byteLength !== challengeBytes || encode(challenge) !== solution.challenge) return false
      const input = new Uint8Array(challengeBytes + 4)
      input.set(challenge)
      new DataView(input.buffer).setUint32(challengeBytes, solution.nonce)
      const hash = new DataView(await crypto.subtle.digest('SHA-256', input))
      if (hash.getUint32(0) >>> (32 - solution.difficulty) !== 0) return false
      return claim(`pow.v1.${solution.sig}`, true, usedChallengeSeconds)
    },
  }
}
