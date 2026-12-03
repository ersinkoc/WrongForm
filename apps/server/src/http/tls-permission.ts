import type { DatabasePools } from '@wrongform/kernel'
import { resolveVerifiedDomain } from '../services/domains/lookup.js'
import type { HttpApp } from './adapter.js'
import { createIpAddressMatcher, normalizeAddress } from './client-ip.js'

const path = '/api/internal/tls/allowed'

export function createTlsPermissionApp(database: Pick<DatabasePools, 'withPlatform'>): HttpApp {
  const isInternal = createIpAddressMatcher(['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '::1', 'fc00::/7'])
  const reply = (status: 200 | 404) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })

  return {
    async fetch(request, peerAddress) {
      const peer = peerAddress && normalizeAddress(peerAddress)
      if (!peer || !isInternal(peer) || request.method !== 'GET') return reply(404)
      const url = new URL(request.url)
      if (url.pathname !== path) return reply(404)
      const domains = url.searchParams.getAll('domain')
      if (domains.length !== 1 || domains[0] === undefined || domains[0].length > 512) return reply(404)
      const match = await resolveVerifiedDomain(database, domains[0])
      return reply(match ? 200 : 404)
    },
  }
}
