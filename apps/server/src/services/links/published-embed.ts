import { normalizeEmbedOrigin } from '@wrongform/builder-core'
import type { PublishedFramePolicy } from '../../http/route.js'

export function readPublishedEmbed(request: Request, allowedOrigins: readonly string[] = []) {
  const params = new URL(request.url).searchParams
  const marker = params.getAll('wf-embed')
  const parents = params.getAll('wf-parent')
  if (marker.length !== 1 || marker[0] !== '1' || parents.length !== 1) return
  const parent = normalizeEmbedOrigin(parents[0] ?? '')
  if (!parent) return
  if (allowedOrigins.length === 0) return { parent, policy: 'public-web' as const }
  const sources = [...new Set(allowedOrigins.flatMap(value => normalizeEmbedOrigin(value) ?? []))]
  if (sources.includes(parent)) {
    const policy: PublishedFramePolicy = sources
    return { parent, policy }
  }
}
