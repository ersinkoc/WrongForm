import { BlockList, isIP, SocketAddress } from 'node:net'
import { trustedProxySchema } from '@wrongform/kernel'

export function normalizeAddress(value: string): string | null {
  const family = isIP(value)
  if (!family || value.includes('%')) return null
  if (family === 4) return value
  const address = new SocketAddress({ address: value, family: 'ipv6' }).address
  return /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1] ?? address
}

export function createIpAddressMatcher(ranges: readonly string[]) {
  const trusted = new BlockList()
  for (const entry of ranges) {
    const [network = '', prefix] = trustedProxySchema.parse(entry).split('/')
    const family = isIP(network) === 4 ? 'ipv4' : 'ipv6'
    if (prefix === undefined) trusted.addAddress(network, family)
    else trusted.addSubnet(network, Number(prefix), family)
  }
  return (address: string) => trusted.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6')
}

export function createClientIpResolver(trustedProxies: readonly string[]) {
  const isTrusted = createIpAddressMatcher(trustedProxies)

  return (peerAddress: string | undefined, forwarded: string | null): string | null => {
    const peer = peerAddress === undefined ? null : normalizeAddress(peerAddress)
    if (!peer || !forwarded || !isTrusted(peer)) return peer

    let client = peer
    for (const hop of forwarded.split(',').reverse()) {
      const next = normalizeAddress(hop.trim())
      if (!next) return peer
      client = next
      if (!isTrusted(client)) break
    }
    return client
  }
}
