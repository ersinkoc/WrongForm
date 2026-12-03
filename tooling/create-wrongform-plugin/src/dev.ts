import { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { relative, sep } from 'node:path'

const excluded = new Set(['.git', 'dist', 'node_modules', 'coverage'])

function ignoredPath(path: string): boolean {
  return path.split(sep).some(part => excluded.has(part) || part.startsWith('.wrongform-'))
}

function runBuild(cliFile: string, directory: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliFile, 'build', '--development', '--directory', directory], { stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`Build exited with ${signal ?? code}`))
    })
  })
}

export async function developPlugin(projectDirectory: string, cliFile: string): Promise<void> {
  const directory = await realpath(projectDirectory)
  await new Promise<void>((resolve, reject) => {
    let closed = false
    let pending = false
    let active: Promise<void> | undefined
    let timer: NodeJS.Timeout | undefined
    const watcher = watch(directory, { recursive: true, ignore: ignoredPath }, (_event, path) => {
      if (path !== null && ignoredPath(path)) return
      clearTimeout(timer)
      timer = setTimeout(rebuild, 80)
    })
    function rebuild(): void {
      if (closed) return
      pending = true
      if (active) return
      pending = false
      active = runBuild(cliFile, directory).catch((error: unknown) => {
        if (!closed) process.stderr.write(`${error instanceof Error ? error.message : 'Build failed'}. Watching for changes.\n`)
      }).finally(() => {
        active = undefined
        if (pending) rebuild()
      })
    }
    function close(): void {
      closed = true
      watcher.close()
      clearTimeout(timer)
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
    }
    function stop(): void {
      close()
      void Promise.resolve(active).then(resolve, reject)
    }
    watcher.on('error', (error: NodeJS.ErrnoException) => {
      // Older runtimes can scan an excluded temporary directory while a build removes it.
      if (error.code === 'ENOENT' && error.path && ignoredPath(relative(directory, error.path))) return
      close()
      void Promise.resolve(active).finally(() => reject(error))
    })
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    process.stdout.write(`Watching ${directory}\n`)
    rebuild()
  })
}
