import type { ProofWork } from './pow-worker.js'

export function solveFormProof({ challenge, difficulty }: ProofWork, signal?: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const worker = new Worker(new URL('./pow-worker.ts', import.meta.url), { type: 'module' })
    const timeout = setTimeout(fail, 32_000)
    const stop = () => {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      worker.terminate()
    }
    const abort = () => { stop(); reject(signal?.reason) }
    function fail() { stop(); reject(new Error('Form protection could not finish')) }
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (typeof data !== 'number' || !Number.isInteger(data) || data < 0 || data > 0xffff_ffff) { fail(); return }
      stop()
      resolve(data)
    }
    worker.onerror = fail
    worker.onmessageerror = fail
    worker.postMessage({ challenge, difficulty })
  })
}
