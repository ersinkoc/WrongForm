import { S3Client } from '@aws-sdk/client-s3'
import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { ServerContext } from '@wrongform/plugin-sdk'
import { createS3Driver } from './driver.js'

const endpoint = v.string().url().refine(value => {
  const url = URL.parse(value)
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname)
    && !url.username && !url.password && !url.search && !url.hash
}, 'Use an HTTP(S) storage endpoint without credentials, query, or fragment.')

const configSchema = v.strictObject({
  bucket: v.string().min(3).max(63).regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/u),
  region: v.string().min(1).regex(/^[a-z0-9-]+$/u),
  endpoint: endpoint.exactOptional(),
  forcePathStyle: v.boolean().default(false),
})

export default defineServer((ctx: Pick<ServerContext, 'storage'>) => {
  ctx.storage.register({ name: 's3', configSchema, create(config) {
    const { bucket, region, endpoint, forcePathStyle } = config
    const client = new S3Client({
      region,
      followRegionRedirects: false,
      forcePathStyle,
      ...(endpoint !== undefined && { endpoint }),
      requestHandler: { connectionTimeout: 5_000, requestTimeout: 60_000, throwOnRequestTimeout: true },
    })
    return createS3Driver(client, bucket)
  } })
})
