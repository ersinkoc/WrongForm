import { BlobServiceClient } from '@azure/storage-blob'
import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { ServerContext } from '@wrongform/plugin-sdk'
import { createAzureDriver } from './driver.js'

const configSchema = v.strictObject({
  container: v.string().min(3).max(63).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  connectionString: v.string().min(1),
})

export default defineServer((ctx: Pick<ServerContext, 'storage'>) => {
  ctx.storage.register({ name: 'azure', configSchema, create({ container, connectionString }) {
    // The pinned Blob SDK forwards these options to its Node HTTP pipeline.
    const options = {
      retryOptions: { tryTimeoutInMs: 60_000, maxTries: 3 },
      redirectOptions: { maxRetries: 0 },
    }
    const service = BlobServiceClient.fromConnectionString(connectionString, options)
    return createAzureDriver(service.getContainerClient(container))
  } })
})
