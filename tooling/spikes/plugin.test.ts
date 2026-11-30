import { createKernel } from '@oxog/plugin'
import { expect, test } from 'vitest'

test('async initialization is topological and 1.0.3 destroys in reverse registration order', async () => {
  const order: string[] = []
  const kernel = createKernel()
  kernel.use({
    name: 'consumer',
    version: '1.0.0',
    dependencies: ['provider'],
    install() { order.push('install consumer') },
    onInit() { order.push('start consumer') },
    onDestroy() { order.push('stop consumer') },
  })
  kernel.use({
    name: 'provider',
    version: '1.0.0',
    install() { order.push('install provider') },
    async onInit() {
      await Promise.resolve()
      order.push('start provider')
    },
    onDestroy() { order.push('stop provider') },
  })
  await kernel.init()
  await kernel.destroy()
  expect(order.filter(entry => !entry.startsWith('install'))).toEqual([
    'start provider', 'start consumer', 'stop provider', 'stop consumer',
  ])
})

test('isolate reports a failed async initializer and starts unrelated plugins', async () => {
  const failures: string[] = []
  const starts: string[] = []
  const kernel = createKernel({
    errorStrategy: 'isolate',
    onError(error, plugin) { failures.push(`${plugin}: ${error.message}`) },
  })
  kernel.use({
    name: 'broken', version: '1.0.0', install() {},
    async onInit() { await Promise.reject(new Error('setup failed')) },
  })
  kernel.use({
    name: 'unrelated', version: '1.0.0', install() {},
    onInit() { starts.push('unrelated') },
  })
  await kernel.init()
  try {
    expect(failures).toEqual(['broken: setup failed'])
    expect(starts).toEqual(['unrelated'])
  } finally {
    await kernel.destroy()
  }
})
