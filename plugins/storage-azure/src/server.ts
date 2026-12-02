import { BlobServiceClient } from '@azure/storage-blob'
import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import { createAzureDriver } from './driver.js'

const configSchema = v.strictObject({
  container: v.string().min(3).max(63).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  connectionString: v.string().min(1),
})

export default defineServer(ctx => {
  ctx.storage.register({ name: 'azure', configSchema, create({ container, connectionString }) {
    const service = BlobServiceClient.fromConnectionString(connectionString, {
      retryOptions: { tryTimeoutInMs: 60_000, maxTries: 3 },
    })
    return createAzureDriver(service.getContainerClient(container))
  } })
})
