import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand, DeleteObjectCommand,
  GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3ServiceException, UploadPartCommand,
} from '@aws-sdk/client-s3'
import type { CompletedPart, ListObjectsV2CommandOutput, S3Client } from '@aws-sdk/client-s3'
import { readStorageParts } from '@wrongform/plugin-sdk'
import type { StorageDriver } from '@wrongform/plugin-sdk'

const partSize = 8 * 1024 ** 2

function isMissing(error: unknown) {
  return error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404
}

function objectSize(size: number | undefined): number {
  if (size === undefined || !Number.isSafeInteger(size) || size < 0) throw new Error('S3 returned an invalid object size')
  return size
}

export function createS3Driver(client: S3Client, bucket: string): StorageDriver & Required<Pick<StorageDriver, 'list'>> {
  return {
    async put(key, body, meta) {
      if (!Number.isSafeInteger(meta.size) || meta.size < 0 || meta.size > partSize * 10_000) {
        throw new RangeError('Invalid S3 upload size')
      }
      const object = { Bucket: bucket, Key: key }
      const parts = readStorageParts(body, meta.size, partSize)
      if (meta.size <= partSize) {
        for await (const bytes of parts) {
          await client.send(new PutObjectCommand({ ...object, Body: bytes, ContentLength: bytes.byteLength, ContentType: meta.mime }))
        }
        return
      }
      const checksum = await client.config.requestChecksumCalculation()
      const { UploadId } = await client.send(new CreateMultipartUploadCommand({
        ...object, ContentType: meta.mime, ...(checksum === 'WHEN_SUPPORTED' && { ChecksumAlgorithm: 'CRC32' }),
      }))
      if (!UploadId) throw new Error('S3 did not return a multipart upload ID')
      const upload = { ...object, UploadId }
      try {
        const completed: CompletedPart[] = []
        for await (const bytes of parts) {
          const PartNumber = completed.length + 1
          const { ETag, ChecksumCRC32, ChecksumCRC32C, ChecksumCRC64NVME } = await client.send(new UploadPartCommand({
            ...upload, PartNumber, Body: bytes, ContentLength: bytes.byteLength,
          }))
          if (!ETag) throw new Error('S3 did not return the multipart part ETag')
          completed.push({ PartNumber, ETag, ChecksumCRC32, ChecksumCRC32C, ChecksumCRC64NVME })
        }
        await client.send(new CompleteMultipartUploadCommand({ ...upload, MultipartUpload: { Parts: completed } }))
      } catch (error) {
        try {
          await client.send(new AbortMultipartUploadCommand(upload))
        } catch (abortError) {
          if (!isMissing(abortError)) throw new AggregateError([error, abortError], 'S3 multipart upload and cancellation failed', { cause: abortError })
        }
        throw error
      }
    },

    async get(key, range) {
      const result = await client.send(new GetObjectCommand({
        Bucket: bucket, Key: key, ...(range && { Range: `bytes=${range.start}-${range.end}` }),
      }))
      if (!result.Body) throw new Error('S3 did not return an object stream')
      const stream = result.Body.transformToWebStream()
      if (range && (
        result.$metadata.httpStatusCode !== 206 || result.ContentLength !== range.end - range.start + 1
        || !result.ContentRange?.startsWith(`bytes ${range.start}-${range.end}/`)
      )) {
        await stream.cancel()
        throw new Error('S3 did not return the requested byte range')
      }
      return stream
    },

    async head(key) {
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
        return { size: objectSize(result.ContentLength) }
      } catch (error) {
        if (isMissing(error)) return null
        throw error
      }
    },

    async *list(prefix) {
      let continuation: string | undefined
      for (;;) {
        const result: ListObjectsV2CommandOutput = await client.send(new ListObjectsV2Command({
          Bucket: bucket, Prefix: prefix, ...(continuation && { ContinuationToken: continuation }),
        }))
        for (const object of result.Contents ?? []) {
          if (!object.Key?.startsWith(prefix)) throw new Error('S3 returned an object outside the requested prefix')
          yield { key: object.Key, size: objectSize(object.Size) }
        }
        if (!result.IsTruncated) return
        const next = result.NextContinuationToken
        if (!next || next === continuation) throw new Error('S3 did not advance object pagination')
        continuation = next
      }
    },

    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
    },
  }
}
