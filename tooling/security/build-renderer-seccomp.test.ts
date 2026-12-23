import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveRendererProfile } from './build-renderer-seccomp.ts'

const allow = 'SCMP_ACT_ALLOW'
const source = {
  defaultAction: 'SCMP_ACT_ERRNO', defaultErrnoRet: 1,
  archMap: [{ architecture: 'SCMP_ARCH_X86_64', subArchitectures: ['SCMP_ARCH_X86'] }],
  syscalls: [
    { names: ['read', 'write'], action: allow },
    { names: ['ptrace'], action: allow, includes: { minKernel: '4.8' } },
    { names: ['mount', 'clone', 'bpf'], action: allow, includes: { caps: ['CAP_SYS_ADMIN'] } },
    { names: ['s390_runtime_instr'], action: allow, includes: { arches: ['s390x'] } },
    { names: ['arch_prctl'], action: allow, includes: { arches: ['amd64'] } },
    { names: ['clone'], action: allow, args: [{ index: 0, value: 2114060288, op: 'SCMP_CMP_MASKED_EQ' }], excludes: { caps: ['CAP_SYS_ADMIN'] } },
    { names: ['clone3'], action: 'SCMP_ACT_ERRNO', errnoRet: 38, excludes: { caps: ['CAP_SYS_ADMIN'] } },
  ],
}

describe('renderer seccomp profile', () => {
  it('drops rules that depend on capabilities the renderer does not have', () => {
    expect(resolveRendererProfile(source).syscalls).toEqual([
      { names: ['read', 'write'], action: allow },
      { names: ['ptrace'], action: allow },
      { names: ['arch_prctl'], action: allow },
      { names: ['clone3'], action: 'SCMP_ACT_ERRNO', errnoRet: 38 },
      { names: ['clone', 'setns', 'unshare', 'chroot'], action: allow },
    ])
  })

  it('rejects conditions it does not know', () => {
    expect(() => resolveRendererProfile({ ...source, syscalls: [{ names: ['read'], action: allow, includes: { minKernel: '9.9' } }] })).toThrow()
  })

  it('ships a deny-by-default profile without privileged calls or unresolved conditions', () => {
    const text = readFileSync(new URL('../../deploy/helm/wrongform/files/renderer-seccomp.json', import.meta.url), 'utf8')
    const profile = JSON.parse(text) as ReturnType<typeof resolveRendererProfile>
    const allowed = new Set(profile.syscalls.filter(rule => rule.action === allow).flatMap(rule => rule.names))
    expect(profile.defaultAction).toBe('SCMP_ACT_ERRNO')
    expect(text).not.toMatch(/"(includes|excludes|minKernel|caps)"/u)
    expect(['clone', 'setns', 'unshare', 'chroot'].filter(name => !allowed.has(name))).toEqual([])
    expect(['mount', 'umount2', 'pivot_root', 'bpf', 'clone3', 'keyctl', 'add_key', 'userfaultfd', 'io_uring_setup', 'perf_event_open',
      'kexec_load', 'init_module', 'finit_module', 'open_by_handle_at', 'reboot', 'settimeofday'].filter(name => allowed.has(name))).toEqual([])
  })
})
