import { readFileSync } from 'node:fs'

const mountsByService = new Map()
for (const line of readFileSync(0, 'utf8').trim().split('\n')) {
  const separator = line.indexOf(' ')
  const service = line.slice(0, separator)
  if (separator <= 0 || mountsByService.has(service)) throw new Error('Invalid Compose container inventory')
  mountsByService.set(service, JSON.parse(line.slice(separator + 1)))
}

for (const [destination, expected] of [
  ['/var/lib/wrongform', { credentials: true, bootstrap: true, app: false }],
  ['/var/lib/wrongform-postgres', { credentials: true, bootstrap: false, postgres: false }],
]) {
  const source = mountsByService.get('credentials')?.find(mount => mount.Destination === destination)
  if (source?.Type !== 'volume' || !source.Name) throw new Error('Missing private Compose volume')

  const missing = new Map(Object.entries(expected))
  for (const [service, mounts] of mountsByService) {
    for (const mount of mounts) {
      if (mount.Name !== source.Name && mount.Destination !== destination) continue
      if (!missing.has(service) || mount.Type !== 'volume' || mount.Name !== source.Name ||
          mount.Destination !== destination || mount.RW !== missing.get(service)) {
        throw new Error('Unexpected private Compose volume mount')
      }
      missing.delete(service)
    }
  }
  if (missing.size > 0) throw new Error('Missing private Compose volume consumer')
}
