import { execFileSync } from 'node:child_process'

export function captureTestSource() {
  const options = { cwd: new URL('../../../', import.meta.url), encoding: 'utf8', timeout: 10_000 } as const
  return {
    headSha: execFileSync('git', ['rev-parse', 'HEAD'], options).trim(),
    clean: execFileSync('git', ['status', '--porcelain=v1', '--untracked-files=normal'], options).length === 0,
  }
}
