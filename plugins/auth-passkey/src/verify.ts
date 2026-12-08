import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { isoBase64URL } from '@simplewebauthn/server/helpers'
import { v } from '@oxog/vld'
import type { PasskeyProvider } from '@wrongform/plugin-sdk'

const base64url = v.string().min(1).max(65_536).regex(/^[A-Za-z0-9_-]+$/u)
const credentialId = base64url.max(1_368)
const wrapper = {
  id: credentialId, rawId: credentialId, type: v.literal('public-key'),
  clientExtensionResults: v.object({}),
}
const registration = v.object({ ...wrapper, response: v.object({ clientDataJSON: base64url, attestationObject: base64url }) })
const authentication = v.object({
  ...wrapper, response: v.object({
    clientDataJSON: base64url, authenticatorData: base64url, signature: base64url, userHandle: base64url.exactOptional(),
  }),
})

export const passkeyProvider: PasskeyProvider = {
  async registrationOptions({ challenge, rpId, userId, userName, displayName, excludedCredentials }) {
    return { ...await generateRegistrationOptions({
      rpID: rpId, rpName: 'WrongForm', challenge: isoBase64URL.toBuffer(challenge), userID: new TextEncoder().encode(userId), userName, userDisplayName: displayName,
      attestationType: 'none', excludeCredentials: excludedCredentials.map(id => ({ id })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    }) }
  },
  async verifyRegistration({ challenge, origin, rpId, response }) {
    const input = registration.safeParse(response)
    if (!input.success || input.data.id !== input.data.rawId) return null
    try {
      const result = await verifyRegistrationResponse({
        response: input.data, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpId,
        expectedType: 'webauthn.create', requireUserPresence: true, requireUserVerification: true,
      })
      return result.verified && result.registrationInfo.userVerified ? result.registrationInfo.credential : null
    } catch { return null }
  },
  async authenticationOptions({ challenge, rpId, allowedCredentials }) {
    return { ...await generateAuthenticationOptions({ rpID: rpId, challenge: isoBase64URL.toBuffer(challenge), userVerification: 'required',
      ...(allowedCredentials && { allowCredentials: allowedCredentials.map(id => ({ id })) }),
    }) }
  },
  async verifyAuthentication({ challenge, origin, rpId, response, credential }) {
    const input = authentication.safeParse(response)
    if (!input.success || input.data.id !== input.data.rawId || input.data.id !== credential.id) return null
    const { userHandle, ...signed } = input.data.response
    try {
      const result = await verifyAuthenticationResponse({
        response: { ...input.data, response: { ...signed, ...(userHandle !== undefined && { userHandle }) } },
        expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpId,
        expectedType: 'webauthn.get', requireUserVerification: true,
        credential: { ...credential, publicKey: new Uint8Array(credential.publicKey) },
      })
      return result.verified && result.authenticationInfo.userVerified ? result.authenticationInfo.newCounter : null
    } catch { return null }
  },
}
