import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { expect, test, vi } from 'vitest'
import { templateNames } from './templates.js'

const execute = promisify(execFile)

async function withCli(run: (directory: string, executable: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-cli-'))
  try {
    await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(directory, 'node_modules'), 'junction')
    await symlink(fileURLToPath(new URL('../templates', import.meta.url)), join(directory, 'templates'), 'junction')
    await writeFile(join(directory, 'package.json'), '{"type":"module","version":"0.0.0"}')
    await mkdir(join(directory, 'dist'))
    const executable = join(directory, 'dist', 'cli.js')
    await build({
      entryPoints: [fileURLToPath(new URL('./cli.ts', import.meta.url))], outfile: executable,
      platform: 'node', format: 'esm', bundle: true, packages: 'external',
    })
    await run(directory, executable)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('runs new, build and check for every template through the CLI', async () => {
  await withCli(async (directory, executable) => {
    const invoke = (...args: string[]) => execute(process.execPath, [executable, ...args], { cwd: directory })
    const help = await invoke('--help')
    expect(help.stdout).toContain('Build plugin bundles')
    await Promise.all(templateNames.map(async template => {
      const id = `sample-${template}`
      const path = join(directory, id)
      const created = await invoke('new', id, '--workspace', '--template', template)
      expect(created.stdout).toContain(path)
      await invoke('build', '--directory', path)
      const checked = await invoke('check', '--directory', path)
      expect(checked.stdout).toContain('Plugin conformance passed')
      const manifest = await readFile(join(path, 'wrongform.plugin.ts'), 'utf8')
      if (template === 'locale') {
        expect(manifest).toContain('"./src/runtime.tsx"')
        await expect(readFile(join(path, 'src', 'locales.ts'), 'utf8')).resolves.toContain('registerPhoneMeta')
        await expect(readFile(join(path, 'src', 'messages.ts'), 'utf8')).resolves.toContain('form.addressCountry')
        await expect(readFile(join(path, 'src', 'consent.ts'), 'utf8')).resolves.toContain('core-fields/checkbox')
      }
      await expect(invoke('new', id, '--workspace')).rejects.toMatchObject({ code: 1 })
      expect(await readFile(join(path, 'wrongform.plugin.ts'), 'utf8')).toBe(manifest)
    }))
    await writeFile(join(directory, 'fixture.json'), '{"fieldValues":{"sample-text":["example"]}}')
    const checked = await invoke('check', '--directory', join(directory, 'sample-field'), '--fixture', 'fixture.json')
    expect(checked.stdout).toContain('Plugin conformance passed')
  })
}, 15_000)

test('dev rebuilds after a source edit and exits cleanly on termination', async () => {
  await withCli(async (directory, executable) => {
    const path = join(directory, 'dev-example')
    await execute(process.execPath, [executable, 'new', 'dev-example', '--template', 'provider'], { cwd: directory })
    const child = spawn(process.execPath, [executable, 'dev', '--directory', path], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += String(chunk) })
    child.stderr.on('data', chunk => { stderr += String(chunk) })
    const output = join(path, 'dist', 'plugin.json')
    try {
      await vi.waitFor(() => expect(stdout).toContain('Built dev-example'), { timeout: 4_000 })
      const before = await readFile(output, 'utf8')
      const scratch = join(path, '.wrongform-source-test')
      await mkdir(scratch)
      await writeFile(join(scratch, 'manifest.mjs'), 'export default {}')
      await rm(scratch, { recursive: true })
      const server = join(path, 'src', 'server.ts')
      await writeFile(server, (await readFile(server, 'utf8')).replace("name: 'memory'", "name: 'memory-dev'"))
      await vi.waitFor(async () => expect(await readFile(output, 'utf8')).not.toBe(before), { timeout: 4_000 })
      await vi.waitFor(() => expect(stdout.match(/Built dev-example/g)).toHaveLength(2))
      expect(stderr).toBe('')
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      expect(await exited).toEqual([0, null])
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit')
        child.kill('SIGKILL')
        await exited
      }
    }
  })
}, 15_000)

test('gives the workspace command a default directory and honors an explicit directory', async () => {
  await withCli(async (directory, executable) => {
    const options = { cwd: directory, env: { ...process.env, WRONGFORM_PLUGIN_WORKSPACE_ROOT: 'plugins' } }
    await execute(process.execPath, [executable, 'new', 'default-path'], options)
    await expect(readFile(join(directory, 'plugins', 'default-path', 'package.json'), 'utf8')).resolves.toContain('"workspace:*"')
    await execute(process.execPath, [executable, 'new', 'custom-path', '--directory', 'custom'], options)
    await expect(readFile(join(directory, 'custom', 'custom-path', 'package.json'), 'utf8')).resolves.toContain('"workspace:*"')
  })
})
