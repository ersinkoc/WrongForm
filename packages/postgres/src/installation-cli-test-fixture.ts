import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const executable = fileURLToPath(new URL('../../../tooling/wrongform-cli/dist/cli.js', import.meta.url))

export function runInstallationCli(args: readonly string[], input?: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [executable, ...args])
    const output: Buffer[] = []
    const errors: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk))
    child.stdin.on('error', reject)
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout: Buffer.concat(output).toString(), stderr: Buffer.concat(errors).toString() }))
    child.stdin.end(input)
  })
}
