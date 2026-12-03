import { mkdtemp, open, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface StagedExport<Result> {
  readonly body: ReadableStream<Uint8Array>
  readonly size: number
  readonly result: Result
}

const readBuffer = 64 * 1024

export async function stageExport<Result, Saved>(signal: AbortSignal,
  write: (out: WritableStream<Uint8Array>) => Promise<Result>, consume: (stage: StagedExport<Result>) => Promise<Saved>,
  directory = tmpdir()): Promise<Saved> {
  signal.throwIfAborted()
  const stage = await mkdtemp(join(directory, 'wrongform-export-'))
  const path = join(stage, 'result')
  try {
    const file = await open(path, 'wx+', 0o600)
    try {
      if (process.platform !== 'win32') await unlink(path)
      let complete = false
      const out = new WritableStream<Uint8Array>({
        async write(bytes) {
          signal.throwIfAborted()
          await file.writeFile(bytes)
        },
        close() { complete = true },
      })
      const result = await write(out)
      if (!complete) throw new Error('The export writer did not close its output')
      signal.throwIfAborted()
      const { size } = await file.stat()
      let position = 0
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          signal.throwIfAborted()
          if (position === size) { controller.close(); return }
          const bytes = new Uint8Array(Math.min(size - position, readBuffer))
          const { bytesRead } = await file.read(bytes, 0, bytes.length, position)
          if (bytesRead === 0) throw new Error('The staged export ended before its expected size')
          position += bytesRead
          controller.enqueue(bytes.subarray(0, bytesRead))
        },
      }, { highWaterMark: 0 })
      return await consume({ body, size, result })
    } finally { await file.close() }
  } finally { await rm(stage, { recursive: true, force: true }) }
}
