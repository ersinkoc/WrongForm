import { BlockList, isIP } from 'node:net'
import { v } from '@oxog/vld'
import { createPublicAddressPolicy } from './address-policy.js'
import type { ResolvedAddress } from './address-policy.js'

function addressType(family: number) {
  return family === 4 ? 'ipv4' : 'ipv6'
}

function privateAddressPolicy() {
  const ipv4 = new BlockList()
  ipv4.addSubnet('10.0.0.0', 8, 'ipv4')
  ipv4.addSubnet('172.16.0.0', 12, 'ipv4')
  ipv4.addSubnet('192.168.0.0', 16, 'ipv4')
  const ipv6 = new BlockList()
  ipv6.addSubnet('fc00::', 7, 'ipv6')
  // BlockList also matches IPv4-mapped addresses, so the two families use separate lists.
  return (address: string, family: number) => family === 4 ? ipv4.check(address, 'ipv4') : ipv6.check(address, 'ipv6')
}

function infrastructureAddressPolicy() {
  const addresses = new BlockList()
  addresses.addAddress('168.63.129.16', 'ipv4')
  addresses.addAddress('fd00:ec2::254', 'ipv6')
  addresses.addAddress('fd20:ce::254', 'ipv6')
  return (address: string, family: number) => addresses.check(address, addressType(family))
}

const isPrivate = privateAddressPolicy()
const isInfrastructure = infrastructureAddressPolicy()

export const privateServiceAddressSchema = v.string().refine(address => {
  const family = isIP(address)
  return family !== 0 && !address.includes('%') && isPrivate(address, family) && !isInfrastructure(address, family)
}, 'Expected a private IPv4 or unique-local IPv6 address.')

const httpsOrigin = v.string().trim().max(2048).refine(raw => {
  const url = URL.parse(raw)
  return url !== null && url.protocol === 'https:' && url.pathname === '/'
    && !url.username && !url.password && !/[?#*]/u.test(url.href) && !url.hostname.endsWith('.')
}, 'Expected a single HTTPS origin without a path, wildcard or credentials.')

export const privateWebhookTargetsSchema = v.array(v.strictObject({
  origin: httpsOrigin, ips: v.array(privateServiceAddressSchema).min(1),
})).refine(targets => new Set(targets.map(({ origin }) => new URL(origin).origin)).size === targets.length,
  'Webhook origins must be unique.')

export type PrivateWebhookTarget = v.infer<typeof privateWebhookTargetsSchema>[number]

export const webhookPortsSchema = v.array(v.number().int().min(1).max(65_535)).min(1).refine(
  ports => new Set(ports).size === ports.length, 'Webhook ports must be unique.')

/** Organizations may use the listed ports. A private target already names its exact origin, including the port. */
export function createWebhookPortPolicy(ports: readonly number[] = [443], targets: readonly PrivateWebhookTarget[] = []) {
  const allowed = new Set(webhookPortsSchema.parse(ports))
  const origins = new Set(targets.map(({ origin }) => new URL(origin).origin))
  return (url: URL): boolean => allowed.has(url.port === '' ? 443 : Number(url.port)) || origins.has(url.origin)
}

export function createWebhookAddressPolicy(targets: readonly PrivateWebhookTarget[]) {
  const entries = privateWebhookTargetsSchema.parse(targets)
  const approved = new Map(entries.map(({ origin, ips }) => {
    const addresses = new BlockList()
    for (const address of ips) addresses.addAddress(address, addressType(isIP(address)))
    return [new URL(origin).origin, addresses] as const
  }))
  const isPublic = createPublicAddressPolicy()

  return (url: URL, { address, family }: ResolvedAddress): boolean => {
    if (address.includes('%') || family !== isIP(address) || (family !== 4 && family !== 6)) return false
    if (isInfrastructure(address, family)) return false
    const pins = approved.get(url.origin)
    return pins ? isPrivate(address, family) && pins.check(address, addressType(family)) : isPublic({ address, family })
  }
}
