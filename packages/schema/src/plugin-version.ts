const releaseVersion = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/u

/** Whether an installed plugin release may run a publication that recorded another version. */
export function runsPublishedPlugin(installed: { readonly version: string; readonly trust?: 'core' | 'platform' | undefined }, published: string): boolean {
  if (installed.version === published) return true
  if (installed.trust !== 'core') return false
  const current = releaseVersion.exec(installed.version)?.slice(1).map(Number)
  const recorded = releaseVersion.exec(published)?.slice(1).map(Number)
  if (!current || !recorded || current[0] !== recorded[0]) return false
  const [, minor = 0, patch = 0] = current
  const [, publishedMinor = 0, publishedPatch = 0] = recorded
  return minor > publishedMinor || (minor === publishedMinor && patch > publishedPatch)
}
