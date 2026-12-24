import { lstat, mkdtemp, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { createLocalStorage } from './local-driver.js'

const key = 't/tnt_test/2030/01/fil_00000000000000000000000000'
const text = (value: string) => new TextEncoder().encode(value)
const stream = (value: string) => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(text(value)); controller.close() } })
const read = (body: ReadableStream<Uint8Array>) => new Response(body).text()

async function temporary(work: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'wrongform-local-storage-'))
  try { await work(root) } finally { await rm(root, { recursive: true, force: true }) }
}

function brokenStream() {
  let first = true
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (first) {
        first = false
        controller.enqueue(text('a'))
      } else controller.error(new Error('Interrupted body'))
    },
  })
}

test('publishes a complete stream atomically and supports inclusive private reads', async () => temporary(async root => {
  const driver = createLocalStorage(root)
  const meta = { size: 6, mime: 'text/plain' }
  expect(await driver.head(key)).toBeNull()
  await driver.put(key, stream('abcdef'), meta)
  expect(await driver.head(key)).toEqual({ size: 6 })
  expect(await read(await driver.get(key))).toBe('abcdef')
  expect(await read(await driver.get(key, { start: 2, end: 4 }))).toBe('cde')
  await expect(driver.get(key, { start: 5, end: 6 })).rejects.toThrow('Invalid file range')
  await expect(driver.get(key, { start: -1, end: 0 })).rejects.toThrow('Invalid file range')
  await expect(driver.put(key, stream('short'), meta)).rejects.toThrow('size')
  await expect(driver.put(key, stream('too long'), meta)).rejects.toThrow('size')
  await expect(driver.put(key, brokenStream(), meta)).rejects.toThrow('Interrupted body')
  expect(await read(await driver.get(key))).toBe('abcdef')
  if (process.platform !== 'win32') expect((await lstat(join(root, key))).mode & 0o777).toBe(0o600)
  await driver.delete(key)
  await driver.delete(key)
  expect(await driver.head(key)).toBeNull()
}))

test.runIf(process.platform === 'linux')('holds no open file for a stream that is unread, cancelled or complete', async () => temporary(async root => {
  const driver = createLocalStorage(root)
  const size = 1024 * 1024
  await driver.put(key, new Blob([new Uint8Array(size)]).stream(), { size, mime: 'application/octet-stream' })
  const held = async () => (await Promise.all((await readdir('/proc/self/fd'))
    .map(entry => readlink('/proc/self/fd/' + entry).catch(() => '')))).filter(path => path.startsWith(root)).length
  const unread = await driver.get(key)
  expect(await held()).toBe(0)
  await unread.cancel()

  const partial = (await driver.get(key)).getReader()
  expect((await partial.read()).done).toBe(false)
  expect(await held()).toBe(1)
  await partial.cancel()
  await expect.poll(held).toBe(0)

  const opening = (await driver.get(key)).getReader()
  const pending = opening.read()
  await opening.cancel()
  expect((await pending).done).toBe(true)
  await expect.poll(held).toBe(0)

  expect((await new Response(await driver.get(key)).arrayBuffer()).byteLength).toBe(size)
  await expect.poll(held).toBe(0)
}))

test('reconciles an unacknowledged disk suffix and rolls back an interrupted append', async () => temporary(async root => {
  const driver = createLocalStorage(root)
  await expect(driver.append(key, stream('bad'), 3)).rejects.toThrow('Stored file is shorter than the acknowledged offset')
  await driver.append(key, stream('abc'), 0)
  await driver.append(key, stream('unacknowledged suffix'), 3)
  await driver.append(key, stream('def'), 3)
  expect(await driver.head(key)).toEqual({ size: 6 })
  expect(await read(await driver.get(key))).toBe('abcdef')
  await expect(driver.append(key, brokenStream(), 6)).rejects.toThrow('Interrupted body')
  expect(await read(await driver.get(key))).toBe('abcdef')
  await expect(driver.append(key, stream('bad'), 8)).rejects.toThrow('Stored file is shorter than the acknowledged offset')
  expect(await read(await driver.get(key))).toBe('abcdef')
}))

test('guards the path and rejects symlinks at storage directories and file entries', async () => temporary(async root => {
  const driver = createLocalStorage(join(root, 'private'))
  expect(() => createLocalStorage('./relative')).toThrow()
  await expect(driver.put('../../outside.txt', stream('bad'), { size: 3, mime: 'text/plain' })).rejects.toThrow('Invalid storage key')
  await driver.put(key, stream('safe'), { size: 4, mime: 'text/plain' })
  const path = join(root, 'private', key)
  const destination = join(root, 'outside.txt')
  await writeFile(destination, 'untouched')
  await rm(path)
  await symlink(destination, path, 'file')
  await expect(driver.get(key)).rejects.toThrow('Invalid stored file')
  await expect(driver.put(key, stream('bad'), { size: 3, mime: 'text/plain' })).rejects.toThrow('Invalid stored file')
  await expect(driver.delete(key)).rejects.toThrow('Invalid stored file')
  await rm(path)
  await rm(dirname(path), { recursive: true })
  await symlink(root, dirname(path), 'junction')
  await expect(driver.put(key, stream('bad'), { size: 3, mime: 'text/plain' })).rejects.toThrow('Invalid storage directory')
  expect(await readFile(destination, 'utf8')).toBe('untouched')
}))
