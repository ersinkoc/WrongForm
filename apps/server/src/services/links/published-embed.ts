import type { PublishedFramePolicy } from '../../http/route.js'

function webOrigin(value: string) {
  if (!/^https?:\/\/[^/?#@\s\\]+\/?$/iu.test(value) || value.length > 512) return
  const url = URL.parse(value)
  if (url && /^[a-z0-9.-]+$/u.test(url.hostname)) return url.origin
}

export function readPublishedEmbed(request: Request, allowedOrigins: readonly string[] = []) {
  const params = new URL(request.url).searchParams
  const marker = params.getAll('wf-embed')
  const parents = params.getAll('wf-parent')
  if (marker.length !== 1 || marker[0] !== '1' || parents.length !== 1) return
  const parent = webOrigin(parents[0] ?? '')
  if (!parent) return
  if (allowedOrigins.length === 0) return { parent, policy: 'public-web' as const }
  const sources = [...new Set(allowedOrigins.flatMap(value => webOrigin(value) ?? []))]
  if (sources.includes(parent)) {
    const policy: PublishedFramePolicy = sources
    return { parent, policy }
  }
}
