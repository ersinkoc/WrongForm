import { createProofHasher } from './pow-digest.js'

export interface ProofWork {
  readonly challenge: string
  readonly difficulty: 16 | 20
}

const worker = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ProofWork>) => void) | null
  postMessage(nonce: number | null): void
}

worker.onmessage = ({ data }) => {
  const { challenge, difficulty } = data
  const bytes = Uint8Array.from(atob(challenge.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0))
  const prefix = createProofHasher(bytes)
  const end = performance.now() + 30_000
  for (let nonce = 0; nonce <= 0xffff_ffff; nonce++) {
    if (prefix(nonce) >>> (32 - difficulty) === 0) { worker.postMessage(nonce); return }
    if ((nonce & 4_095) === 0 && performance.now() >= end) break
  }
  worker.postMessage(null)
}
