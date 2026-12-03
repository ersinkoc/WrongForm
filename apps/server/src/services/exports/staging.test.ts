import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { storeCanonicalFile } from '../files/canonical-file.js'
import { createLocalStorage } from '../files/local-driver.js'
import { stageExport } from './staging.js'

const encoder = new TextEncoder()

async function isolated(run: (root: string, stagingRoot: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'wrongform-export-test-'))
  const stagingRoot = join(root, 'staging')
  try {
    await mkdir(stagingRoot, { mode: 0o700 })
    await run(root, stagingRoot)
    expect(await readdir(stagingRoot)).toEqual([])
  } finally { await rm(root, { recursive: true, force: true }) }
}

async function writeChunks(out: WritableStream<Uint8Array>, chunks: readonly string[], close: boolean) {
  const writer = out.getWriter()
  try {
    for (const chunk of chunks) await writer.write(encoder.encode(chunk))
    if (close) await writer.close()
  } finally { writer.releaseLock() }
}

test('measures bytes and stores a closed export through the real private local driver', async () => {
  await isolated(async (root, stagingRoot) => {
    const driver = createLocalStorage(join(root, 'files'))
    const storageKey = 't/fixture/2026/12/fil_0123456789ABCDEFGHJKMNPQRS'
    const chunks = ['Yanıt\r\n', 'Ürün\r\n']
    const bytes = encoder.encode(chunks.join(''))
    let sourceClosed = false
    const result = await stageExport(new AbortController().signal, async out => {
      await writeChunks(out, chunks, true)
      sourceClosed = true
      return { rowCount: 1 }
    }, async ({ body, size, result }) => {
      expect(sourceClosed).toBe(true)
      expect(size).toBe(bytes.length)
      expect(result.rowCount).toBe(1)
      return storeCanonicalFile(driver, { storageKey, size, mime: 'text/csv' }, body)
    }, stagingRoot)
    expect(result).toBe(createHash('sha256').update(bytes).digest('hex'))
    expect(await driver.head(storageKey)).toEqual({ size: bytes.length })
    expect(await new Response(await driver.get(storageKey)).text()).toBe(chunks.join(''))
  })
})

test('removes partial preparation after writer or storage failure and never stores an open writer', async () => {
  await isolated(async (_root, stagingRoot) => {
    const signal = new AbortController().signal
    const store = vi.fn(async () => { throw new Error('test storage failure') })
    await expect(stageExport(signal, async out => {
      await writeChunks(out, ['partial fixture'], false)
      throw new Error('test writer failure')
    }, store, stagingRoot)).rejects.toThrow('test writer failure')
    expect(await readdir(stagingRoot)).toEqual([])
    await expect(stageExport(signal, out => writeChunks(out, ['partial fixture'], false), store, stagingRoot))
      .rejects.toThrow('The export writer did not close its output')
    expect(store).not.toHaveBeenCalled()
    await expect(stageExport(signal, out => writeChunks(out, ['ready fixture'], true), store, stagingRoot))
      .rejects.toThrow('test storage failure')
    expect(store).toHaveBeenCalledOnce()
  })
})

test('cancels the preparation before storage when the selected rows are interrupted', async () => {
  await isolated(async (_root, stagingRoot) => {
    const controller = new AbortController()
    const store = vi.fn(async () => {})
    await expect(stageExport(controller.signal, async out => {
      await writeChunks(out, ['first fixture'], false)
      controller.abort(new Error('test export interrupted'))
      await writeChunks(out, ['second fixture'], true)
    }, store, stagingRoot)).rejects.toThrow('test export interrupted')
    expect(store).not.toHaveBeenCalled()
  })
})
