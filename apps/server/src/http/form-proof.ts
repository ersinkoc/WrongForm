import { readLimitedText } from './json.js'
import type { HttpRequest } from './route.js'

export async function readSameOriginFormProof({ request, customDomain }: HttpRequest): Promise<string | undefined> {
  const origin = customDomain?.origin ?? new URL(request.url).origin
  const requestOrigin = request.headers.get('origin')
  // The document's no-referrer policy can hide Origin on a native form navigation.
  const sameOrigin = requestOrigin === origin ||
    (requestOrigin === 'null' && request.headers.get('sec-fetch-site') === 'same-origin')
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (!sameOrigin || mediaType !== 'application/x-www-form-urlencoded') return
  const [proof, duplicate] = new URLSearchParams(await readLimitedText(request, 512)).getAll('proof')
  if (proof && duplicate === undefined) return proof
}
