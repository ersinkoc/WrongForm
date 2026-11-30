import { BlockList, isIP } from 'node:net'

export interface ResolvedAddress {
  readonly address: string
  readonly family: number
}

const reservedIpv4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const
const reservedIpv6 = [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const

export function createPublicAddressPolicy(): (target: ResolvedAddress) => boolean {
  const blocked = new BlockList()
  for (const [address, width] of reservedIpv4) blocked.addSubnet(address, width, 'ipv4')
  for (const [address, width] of reservedIpv6) blocked.addSubnet(address, width, 'ipv6')
  const globalIpv6 = new BlockList()
  globalIpv6.addSubnet('2000::', 3, 'ipv6')
  return ({ address, family }) => {
    if (address.includes('%') || ![4, 6].includes(family) || isIP(address) !== family) return false
    if (family === 4) return !blocked.check(address, 'ipv4')
    return globalIpv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
  }
}
