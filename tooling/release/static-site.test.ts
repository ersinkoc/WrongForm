import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { assembleStaticSite } from './static-site.ts'

const candidate = 'a'.repeat(40)
const catalog = '{"kernel":"0.0.0","items":[]}'
const digest = createHash('sha256').update(catalog).digest('hex')
const report = { candidate, ci: { id: 101 }, plugins: { id: 102, state: 'passed', catalog: { digest } } }
let temporary: string
let handbook: string
let directory: string
let output: string

beforeEach(() => {
  temporary = mkdtempSync(join(tmpdir(), 'wrongform-release-site-'))
  handbook = join(temporary, 'handbook')
  directory = join(temporary, 'directory')
  output = join(temporary, 'site')
  mkdirSync(join(handbook, 'assets'), { recursive: true })
  mkdirSync(join(directory, 'assets'), { recursive: true })
  for (const file of ['index.html', 'api.html', 'sdk.html', 'wfx.html', 'components.html',
    'openapi.json', 'sdk-reference.json', 'wfx-reference.json', 'assets/site.js']) {
    writeFileSync(join(handbook, file), file)
  }
  writeFileSync(join(directory, 'index.html'), 'directory')
  writeFileSync(join(directory, 'plugin-catalog.json'), catalog)
  writeFileSync(join(directory, 'assets/site.js'), 'directory JS')
  writeFileSync(join(directory, 'runs.json'), '{"workflow_runs":[]}')
})
afterEach(() => rmSync(temporary, { recursive: true, force: true }))

it('preserves both builds below relative routes and hashes every published file', () => {
  assembleStaticSite(handbook, directory, report, output)
  const contents = readFileSync(join(output, 'index.html'), 'utf8')
  expect(contents).toContain('href="./docs/"')
  expect(contents).toContain('href="./plugins/"')
  const manifest = JSON.parse(readFileSync(join(output, 'release-site.json'), 'utf8'))
  expect(manifest).toMatchObject({ candidate, ciRunId: 101, pluginRunId: 102 })
  expect(Object.keys(manifest.files)).toHaveLength(13)
  for (const [file, hash] of Object.entries(manifest.files)) {
    expect(createHash('sha256').update(readFileSync(join(output, file))).digest('hex')).toBe(hash)
  }
  expect(readFileSync(join(output, 'plugins/plugin-catalog.json'), 'utf8')).toBe(catalog)
  expect(existsSync(join(output, 'plugins/runs.json'))).toBe(false)
})

it('rejects a changed directory or missing reference and keeps the destination absent', () => {
  writeFileSync(join(directory, 'plugin-catalog.json'), '{}')
  expect(() => assembleStaticSite(handbook, directory, report, output)).toThrow('Plugin catalog has changed')
  expect(existsSync(output)).toBe(false)
  writeFileSync(join(directory, 'plugin-catalog.json'), catalog)
  rmSync(join(handbook, 'openapi.json'))
  expect(() => assembleStaticSite(handbook, directory, report, output)).toThrow(/openapi/u)
  expect(existsSync(output)).toBe(false)
})

it('requires a verified catalog, rejects symlinks, and protects an existing site', () => {
  expect(() => assembleStaticSite(handbook, directory, { ...report, plugins: { state: 'mismatch' } }, output)).toThrow()
  symlinkSync(join(directory, 'runs.json'), join(handbook, 'assets/link.json'))
  expect(() => assembleStaticSite(handbook, directory, report, output)).toThrow(/symbolic link/u)
  rmSync(join(handbook, 'assets/link.json'))
  mkdirSync(output)
  writeFileSync(join(output, 'index.html'), 'existing site')
  expect(() => assembleStaticSite(handbook, directory, report, output)).toThrow(/exists/u)
  expect(readFileSync(join(output, 'index.html'), 'utf8')).toBe('existing site')
})
