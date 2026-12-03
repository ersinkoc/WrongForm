import { Resolver } from 'node:dns/promises'
import { createSafeFetch } from '@wrongform/kernel'

export type VerificationMethod = 'dns' | 'http'
type VerificationInput = {
  readonly hostname: string
  readonly method: VerificationMethod
  readonly proof: string
  readonly signal: AbortSignal
}
export type DomainProofCheck = (input: VerificationInput) => Promise<boolean>

const deadlineMs = 3_000

async function resolveTxt(host: string, signal: AbortSignal) {
  const resolver = new Resolver({ timeout: deadlineMs, tries: 1 })
  const cancel = () => resolver.cancel()
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  try { return await resolver.resolveTxt(host) }
  finally { signal.removeEventListener('abort', cancel) }
}

export function createDomainProofCheck({
  txt = resolveTxt,
  fetchForHost = (hostname: string) => createSafeFetch([hostname], { maximumBytes: 512 }),
}: {
  readonly txt?: (host: string, signal: AbortSignal) => Promise<readonly (readonly string[])[]>
  readonly fetchForHost?: (hostname: string) => ReturnType<typeof createSafeFetch>
} = {}): DomainProofCheck {
  return async ({ method, hostname, proof, signal }) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(deadlineMs)])
    try {
      deadline.throwIfAborted()
      if (method === 'dns') {
        const records = await txt(`_wrongform-verify.${hostname}.`, deadline)
        return !deadline.aborted && records.some(chunks => chunks.join('') === proof)
      }
      const fetch = fetchForHost(hostname)
      const response = await fetch(`http://${hostname}/.well-known/wrongform-verify/${proof}`, {
        method: 'GET', redirect: 'error', timeoutMs: deadlineMs, signal: deadline,
      })
      return response.status === 200 && (await response.text()).trim() === proof && !deadline.aborted
    } catch { return false }
  }
}
