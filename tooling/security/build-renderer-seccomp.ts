import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'

const checksum = '6416b47770785a41ac59073cdc77d9fe98517df2799dc83ef207e622de3053f6'
const target = fileURLToPath(new URL('../../deploy/helm/wrongform/files/renderer-seccomp.json', import.meta.url))
const sandboxCalls = ['clone', 'setns', 'unshare', 'chroot']
const architectures = ['amd64', 'arm64']

const conditions = v.strictObject({
  caps: v.array(v.string()).exactOptional(), arches: v.array(v.string()).exactOptional(), minKernel: v.literal('4.8').exactOptional(),
})
const rule = v.strictObject({
  names: v.array(v.string()).min(1), action: v.enum(['SCMP_ACT_ALLOW', 'SCMP_ACT_ERRNO']), errnoRet: v.number().exactOptional(),
  args: v.array(v.strictObject({
    index: v.number(), value: v.number(), valueTwo: v.number().exactOptional(), op: v.string(),
  })).exactOptional(),
  comment: v.string().exactOptional(), includes: conditions.exactOptional(), excludes: conditions.exactOptional(),
})
const mobyProfile = v.strictObject({
  defaultAction: v.literal('SCMP_ACT_ERRNO'), defaultErrnoRet: v.literal(1),
  archMap: v.array(v.strictObject({ architecture: v.string(), subArchitectures: v.array(v.string()).nullable() })), syscalls: v.array(rule),
})

// Kubernetes runtimes ignore Moby's includes and excludes, so resolve them for a container without capabilities.
export function resolveRendererProfile(input: unknown) {
  const { defaultAction, defaultErrnoRet, syscalls } = mobyProfile.parse(input)
  const resolved = syscalls.flatMap(({ names, action, errnoRet, args, includes, excludes }) => {
    if (includes?.caps?.length) return []
    if (includes?.arches && !includes.arches.some(name => architectures.includes(name))) return []
    if (excludes?.arches?.some(name => architectures.includes(name))) return []
    const remaining = names.filter(name => !sandboxCalls.includes(name))
    return remaining.length ? [{ names: remaining, action, ...(errnoRet !== undefined && { errnoRet }), ...(args && { args }) }] : []
  })
  return {
    defaultAction, defaultErrnoRet,
    architectures: ['SCMP_ARCH_X86_64', 'SCMP_ARCH_X86', 'SCMP_ARCH_X32', 'SCMP_ARCH_AARCH64', 'SCMP_ARCH_ARM'],
    syscalls: [...resolved, { names: sandboxCalls, action: 'SCMP_ACT_ALLOW' as const }],
  }
}

if (import.meta.main) {
  const [source, ...extra] = process.argv.slice(2)
  if (!source || extra.length) throw new Error('Pass the default seccomp profile from Moby docker-v29.10.0')
  const profile = await readFile(source)
  if (createHash('sha256').update(profile).digest('hex') !== checksum) throw new Error('The seccomp profile does not match the pinned Moby release')
  await writeFile(target, JSON.stringify(resolveRendererProfile(JSON.parse(profile.toString('utf8'))), null, 2) + '\n')
}
