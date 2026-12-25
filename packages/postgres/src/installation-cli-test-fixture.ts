import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const executable = fileURLToPath(new URL('../../../tooling/wrongform-cli/dist/cli.js', import.meta.url))

export function launchInstallationCli(args: readonly string[], input?: string, env?: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [executable, ...args], { ...(env !== undefined && { env }) })
  const output: Buffer[] = []
  const errors: Buffer[] = []
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
  child.stderr.on('data', (chunk: Buffer) => errors.push(chunk))
  const stdout = () => Buffer.concat(output).toString()
  const stderr = () => Buffer.concat(errors).toString()
  const result = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.stdin.on('error', reject)
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout: stdout(), stderr: stderr() }))
    child.stdin.end(input)
  })
  return { child, result, stdout, stderr }
}

/** Runs one command. A command that hangs is stopped and named, since the test timeout alone does not tell which one it was. */
export async function runInstallationCli(args: readonly string[], input?: string, env?: NodeJS.ProcessEnv) {
  const { child, result, stderr } = launchInstallationCli(args, input, env)
  let expired = false
  const timer = setTimeout(() => {
    expired = true
    child.kill('SIGKILL')
  }, 90_000)
  try {
    const finished = await result
    if (expired) throw new Error(`The command did not finish within 90 seconds: ${args.join(' ')}\n${stderr()}`)
    return finished
  } finally { clearTimeout(timer) }
}
