import { nodesInScope } from '@wrongform/builder-core'
import type { ValuePath } from '@wrongform/engine'
import { repeatPropsSchema, WfError } from '@wrongform/kernel'
import type { RateLimitRule, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import type { PreparedRespondent } from './session-start.js'

type PublishedSchema = PreparedRespondent['form']['schema']

export function respondentContributionIpLimit(clientIp: string | null): RateLimitRule {
  return { namespace: 'respondent-remote-ip', subject: clientIp ?? 'unavailable', limit: 240, windowMs: 60_000 }
}

export function respondentContributionSessionLimit(id: string): RateLimitRule {
  return { namespace: 'respondent-remote-session', subject: id, limit: 60, windowMs: 60_000 }
}

export function publishedFieldAtPath({ pages, nodes }: PublishedSchema, path: ValuePath) {
  let roots = pages.flatMap(page => page.children)
  for (let depth = 0; depth < path.length; depth += 2) {
    const key = path[depth]
    const node = Array.from(nodesInScope(nodes, roots)).find(candidate => 'key' in candidate && candidate.key === key)
    if (depth === path.length - 1) return node?.kind === 'field' ? node : undefined
    if (node?.kind !== 'repeat') return
    const index = path[depth + 1]
    const parsed = repeatPropsSchema.safeParse(node.props)
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || !parsed.success || index >= parsed.data.max) return
    roots = node.children
  }
}

export function unavailableContribution(): never {
  throw new WfError('plugin.unavailable', 'The published form service is unavailable')
}

export type PublicationPluginKernel = Pick<WrongformKernel, 'isCurrentPlugin' | 'runsPublishedPlugin'>

/** Built-in plugins may serve publications from earlier releases of the same major version. Others need the recorded version. */
export function servesPublication(kernel: PublicationPluginKernel, installed: { readonly id: string; readonly version: string; readonly candidate: string | null },
  published: string) {
  return (installed.version === published || kernel.runsPublishedPlugin?.(installed.id, published) === true)
    && kernel.isCurrentPlugin?.(installed.id, installed.candidate) === true
}

export async function requirePinnedContribution(tx: SqlExecutor, { link, form }: PreparedRespondent, pluginId: string,
  kernel: PublicationPluginKernel) {
  const installed = (await effectivePluginInstallations(tx, link.tenantId)).get(pluginId)
  const published = Object.hasOwn(form.pluginLock, pluginId) ? form.pluginLock[pluginId] : undefined
  if (!installed || published === undefined || !servesPublication(kernel, installed, published)) unavailableContribution()
}

export async function runPublishedContribution<Result>(parent: AbortSignal, timeoutMs: number, run: (signal: AbortSignal) => Promise<Result>) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(timeoutMs)])
  signal.throwIfAborted()
  let onAbort: (() => void) | undefined
  const deadline = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  const work = Promise.resolve().then(() => { signal.throwIfAborted(); return run(signal) })
  try { return await Promise.race([work, deadline]) } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort)
  }
}
