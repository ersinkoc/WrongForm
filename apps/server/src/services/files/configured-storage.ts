import { WfError, type StorageDriver, type WrongformConfig, type WrongformKernel } from '@wrongform/kernel'
import { createObjectStagingStorage } from './object-staging.js'
import type { UploadStorage, UploadStorageSelection } from './upload-records.js'

type RegisteredStorage = NonNullable<ReturnType<WrongformKernel['registries']['storage']['get']>>
type ResolveStorage = (name: string) => Pick<RegisteredStorage, 'configSchema' | 'create'> | undefined

function invalidStorage(adapter: string, message: string): WfError {
  return new WfError('validation.wrongform_storage', message, { adapter })
}

function resumableDriver(name: string, driver: StorageDriver): UploadStorage['driver'] {
  if (driver.append) {
    return {
      put: driver.put.bind(driver),
      append: driver.append.bind(driver),
      get: driver.get.bind(driver),
      head: driver.head.bind(driver),
      delete: driver.delete.bind(driver),
      ...(driver.list && { list: driver.list.bind(driver) }),
      ...(driver.presignGet && { presignGet: driver.presignGet.bind(driver) }),
    }
  }
  if (driver.list) return createObjectStagingStorage(driver, driver.list.bind(driver))
  throw invalidStorage(name, 'The configured storage adapter cannot resume uploads')
}

export function configuredUploadStorage(config: WrongformConfig['storage'], resolve: ResolveStorage): UploadStorageSelection | undefined {
  const candidates = { local: config.localRoot === undefined ? undefined : { root: config.localRoot }, s3: config.s3, azure: config.azure }
  const drivers = new Map<string, UploadStorage>()
  for (const [name, input] of Object.entries(candidates)) {
    if (input === undefined) continue
    const adapter = resolve(name)
    if (!adapter) {
      if (name === 'local') continue
      throw invalidStorage(name, 'The configured cloud storage plugin is unavailable')
    }
    const result = adapter.configSchema.safeParse(input)
    if (!result.success) throw invalidStorage(name, 'Invalid configuration for the file storage adapter')
    let driver: StorageDriver
    try {
      driver = adapter.create(result.data)
    } catch {
      throw invalidStorage(name, 'The configured file storage adapter could not be initialized')
    }
    drivers.set(name, { name, driver: resumableDriver(name, driver) })
  }
  const selected = drivers.get(config.default)
  if (!selected) {
    if (config.default === 's3' || config.default === 'azure') {
      throw invalidStorage(config.default, 'The selected cloud storage adapter requires configuration')
    }
    return
  }
  drivers.delete(selected.name)
  return { ...selected, ...(drivers.size > 0 && { additional: drivers }) }
}
