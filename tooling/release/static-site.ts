import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { v } from '@oxog/vld'

const readinessReport = v.object({
  candidate: v.string().regex(/^[0-9a-f]{40}$/u),
  ci: v.object({ id: v.number().int().positive() }),
  plugins: v.object({ id: v.number().int().positive(), state: v.literal('passed'),
    catalog: v.object({ digest: v.string().regex(/^[0-9a-f]{64}$/u) }),
  }),
})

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
    copyBuild(handbook, 'docs', ['index.html', 'api.html', 'sdk.html', 'wfx.html', 'components.html',
      'openapi.json', 'sdk-reference.json', 'wfx-reference.json', 'assets'])
    copyBuild(directory, 'plugins', ['index.html', 'plugin-catalog.json', 'assets'])
    if (files['plugins/plugin-catalog.json'] !== plugins.catalog.digest) throw new Error('Plugin catalog has changed')
    const manifest = { candidate, ciRunId: ci.id, pluginRunId: plugins.id, files }
    writeFileSync(join(stagedSite, 'release-site.json'), JSON.stringify(manifest, null, 2) + '\n')
    mkdirSync(target)
    try { renameSync(stagedSite, target) } catch (error) {
      rmdirSync(target)
      throw error
    }
    return manifest
  } finally { rmSync(stage, { recursive: true, force: true }) }
}

if (import.meta.main) {
  const [handbook, directory, reportFile, output, ...extra] = process.argv.slice(2)
  if (!handbook || !directory || !reportFile || !output || extra.length) {
    throw new Error('Usage: node tooling/release/static-site.ts HANDBOOK_DIR PLUGIN_DIR READINESS_JSON OUTPUT_DIR')
  }
  const report: unknown = JSON.parse(readFileSync(reportFile, 'utf8'))
  const manifest = assembleStaticSite(handbook, directory, report, output)
  process.stdout.write(`Prepared ${Object.keys(manifest.files).length} files for ${manifest.candidate}\n`)
}
