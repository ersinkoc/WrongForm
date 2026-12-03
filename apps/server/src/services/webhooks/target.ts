import { createHash } from 'node:crypto'

export function webhookTargetHash(url: string): string {
  return createHash('sha256').update(url).digest('hex')
}
