import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { v } from '@oxog/vld'

const commit = v.string().regex(/^[0-9a-f]{40}$/u)
const sha256 = v.string().regex(/^[0-9a-f]{64}$/u)
const runId = v.number().int().positive()
const siteEvidence = {
  candidate: commit,
  ci: v.object({ id: runId }),
  plugins: v.object({ id: runId, state: v.literal('passed'), catalog: v.object({ digest: sha256 }) }),
}
const readinessReport = v.object(siteEvidence)
const publicationReport = v.object({
  ...siteEvidence,
  candidateAcceptancePassed: v.literal(true),
  releaseSite: v.object({ manifestSha256: sha256 }),
})
const siteManifest = v.strictObject({
  candidate: commit,
  ciRunId: runId,
  pluginRunId: runId,
  files: v.record(v.string(), sha256),
})
const manifestName = 'release-site.json'
const docsFiles = ['index.html', 'api.html', 'sdk.html', 'wfx.html', 'components.html',
  'openapi.json', 'sdk-reference.json', 'wfx-reference.json'] as const
const pluginFiles = ['index.html', 'plugin-catalog.json'] as const
const requiredFiles = ['index.html', ...docsFiles.map(file => `docs/${file}`), ...pluginFiles.map(file => `plugins/${file}`)]

const landing = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WrongForm</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; color: #e9f2ee; background: #10231e; }
  body { margin: 0; min-height: 100svh; display: grid; align-items: center; }
  main { width: min(36rem, calc(100% - 3rem)); margin: 3rem auto; }
  h1 { margin: 0 0 1.5rem; font-size: clamp(2.5rem, 8vw, 4rem); letter-spacing: -.05em; }
  nav { display: grid; gap: .75rem; }
  a { border: 1px solid #6f947f; border-radius: .75rem; padding: 1rem 1.25rem;
    color: #e9f2ee; background: #1a332a; text-underline-offset: .2em; font-weight: 600; }
  a:hover, a:focus-visible { background: #284638; }
  a:focus-visible { outline: 2px solid #9de8bf; outline-offset: 3px; }
</style>
<main>
  <h1>WrongForm</h1>
  <nav aria-label="Resources">
    <a href="./docs/">Documentation</a>
    <a href="./plugins/">Plugin directory</a>
  </nav>
</main>
</html>
`

export function assembleStaticSite(handbook: string, directory: string, report: unknown, output: string) {
  const { candidate, ci, plugins } = readinessReport.parse(report)
  const target = resolve(output)
  const stage = mkdtempSync(join(dirname(target), '.wrongform-site-'))
  const stagedSite = join(stage, 'site')
  const files: Record<string, string> = {}
  function write(relative: string, contents: string | Buffer) {
    writeFileSync(join(stagedSite, relative), contents, { flag: 'wx' })
    files[relative] = createHash('sha256').update(contents).digest('hex')
  }
  function copy(source: string, relative: string) {
    const type = lstatSync(source)
    if (type.isDirectory()) {
      mkdirSync(join(stagedSite, relative))
      for (const entry of readdirSync(source).sort()) copy(join(source, entry), `${relative}/${entry}`)
    } else if (type.isFile()) {
      write(relative, readFileSync(source))
    } else throw new Error(`Unexpected static site input (symbolic link or special file): ${source}`)
  }
  function copyBuild(source: string, prefix: string, entries: readonly string[]) {
    mkdirSync(join(stagedSite, prefix))
    for (const entry of entries) copy(join(source, entry), `${prefix}/${entry}`)
  }
  try {
    mkdirSync(stagedSite)
    write('index.html', landing)
    copyBuild(handbook, 'docs', [...docsFiles, 'assets'])
    copyBuild(directory, 'plugins', [...pluginFiles, 'assets'])
    if (files['plugins/plugin-catalog.json'] !== plugins.catalog.digest) throw new Error('Plugin catalog has changed')
    const manifest = { candidate, ciRunId: ci.id, pluginRunId: plugins.id, files }
    writeFileSync(join(stagedSite, manifestName), JSON.stringify(manifest, null, 2) + '\n')
    mkdirSync(target)
    try { renameSync(stagedSite, target) } catch (error) {
      rmdirSync(target)
      throw error
    }
    return manifest
  } finally { rmSync(stage, { recursive: true, force: true }) }
}

export function verifyStaticSite(directory: string, report: unknown) {
  const { candidate, ci, plugins, releaseSite } = publicationReport.parse(report)
  if (!lstatSync(directory).isDirectory()) throw new Error('Expected a regular release site directory')
  const manifestPath = join(directory, manifestName)
  if (!lstatSync(manifestPath).isFile()) throw new Error('Expected a regular release site manifest file')
  const bytes = readFileSync(manifestPath)
  if (createHash('sha256').update(bytes).digest('hex') !== releaseSite.manifestSha256) {
    throw new Error('The site manifest digest differs from the accepted candidate report')
  }
  const manifest = siteManifest.parse(JSON.parse(bytes.toString('utf8')))
  if (manifest.candidate !== candidate || manifest.ciRunId !== ci.id || manifest.pluginRunId !== plugins.id) {
    throw new Error('The site candidate or source runs differ from the accepted candidate report')
  }
  if (manifest.files['plugins/plugin-catalog.json'] !== plugins.catalog.digest) {
    throw new Error('The site catalog differs from the accepted candidate report')
  }
  const remaining = new Map(Object.entries(manifest.files))
  for (const file of requiredFiles) {
    if (!remaining.has(file)) throw new Error(`The manifest is missing required site file ${file}`)
  }

  function verifyDirectory(path: string, prefix: string) {
    for (const entry of readdirSync(path).sort()) {
      const file = prefix + entry
      if (file === manifestName) continue
      const location = join(path, entry)
      const stat = lstatSync(location)
      if (stat.isDirectory()) {
        verifyDirectory(location, `${file}/`)
        continue
      }
      if (!stat.isFile()) throw new Error(`Found a symbolic link or special file: ${JSON.stringify(file)}`)
      const expected = remaining.get(file)
      if (!expected) throw new Error(`Found an unexpected site file: ${JSON.stringify(file)}`)
      if (createHash('sha256').update(readFileSync(location)).digest('hex') !== expected) {
        throw new Error(`Incorrect digest for site file ${JSON.stringify(file)}`)
      }
      remaining.delete(file)
    }
  }
  verifyDirectory(directory, '')
  if (remaining.size) throw new Error(`The site is missing ${JSON.stringify(remaining.keys().next().value)}`)
  return { candidate, ciRunId: ci.id, pluginRunId: plugins.id, fileCount: Object.keys(manifest.files).length }
}

function main(args: readonly string[]) {
  if (args[0] === 'verify') {
    const [, directory, reportFile, ...extra] = args
    if (!directory || !reportFile || extra.length) {
      throw new Error('Usage: node tooling/release/static-site.ts verify SITE_DIR READINESS_JSON')
    }
    const report = verifyStaticSite(directory, JSON.parse(readFileSync(reportFile, 'utf8')))
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    return
  }
  const [handbook, directory, reportFile, output, ...extra] = args
  if (!handbook || !directory || !reportFile || !output || extra.length) {
    throw new Error('Usage: node tooling/release/static-site.ts HANDBOOK_DIR PLUGIN_DIR READINESS_JSON OUTPUT_DIR')
  }
  const report: unknown = JSON.parse(readFileSync(reportFile, 'utf8'))
  const manifest = assembleStaticSite(handbook, directory, report, output)
  process.stdout.write(`Prepared ${Object.keys(manifest.files).length} files for ${manifest.candidate}\n`)
}

if (import.meta.main) main(process.argv.slice(2))
