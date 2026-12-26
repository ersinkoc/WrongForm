import { WfError } from '@wrongform/kernel'
import { verifyAttachment } from '../exports/attachments.js'
import { uploadStorageFor } from './upload-records.js'
import type { UploadStorageSelection } from './upload-records.js'

interface PrivateSource {
  readonly adapter: string
  readonly storageKey: string
  readonly sha256: string
  readonly size: number
  readonly status: string
}

export async function readVerifiedSourceBytes(storage: UploadStorageSelection, file: PrivateSource, signal: AbortSignal,
  kind: 'PDF' | 'DOCX' | 'image' | 'text') {
  const unavailable = () => new WfError('documents.not_found', `The ${kind} source is unavailable`)
  const storageUnavailable = (error: unknown): never => {
    if (error instanceof WfError) throw error
    throw new WfError('plugin.unavailable', `Private ${kind} storage is unavailable`)
  }
  if (file.status !== 'clean') throw unavailable()
  const driver = uploadStorageFor(storage, file.adapter)?.driver
  if (!driver) throw new WfError('plugin.unavailable', `Private ${kind} storage is unavailable`)
  signal.throwIfAborted()
  const info = await driver.head(file.storageKey).catch(error => {
    signal.throwIfAborted()
    return storageUnavailable(error)
  })
  if (info?.size !== file.size) throw unavailable()
  const source = await driver.get(file.storageKey).catch(error => {
    signal.throwIfAborted()
    return storageUnavailable(error)
  })
  try {
    const checked = verifyAttachment(source, file, signal)
    return new Uint8Array(await new Response(checked).arrayBuffer())
  } catch {
    signal.throwIfAborted()
    throw unavailable()
  }
}
