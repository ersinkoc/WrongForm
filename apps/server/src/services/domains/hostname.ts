import { isIP } from 'node:net'

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u

export function normalizeDomainHostname(input: string): string | undefined {
  if (/[\s\p{Cc}/\\@#?:%]/u.test(input)) return
  const hostname = URL.parse('https://' + input)?.hostname.replace(/\.$/u, '')
  if (!hostname || hostname.length > 253 || isIP(hostname)) return
  const labels = hostname.split('.')
  if (labels.length >= 2 && labels.every(label => dnsLabel.test(label))) return hostname
}
