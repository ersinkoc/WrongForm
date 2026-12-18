import { expect, test } from 'vitest'
import { maxPendingJobs } from '../src/contracts.js'
import { JobSlots } from '../src/job-slots.js'

test('bounds pending renderer jobs and reuses a cancelled waiting position', async () => {
  const slots = new JobSlots(1)
  let release!: () => void
  const activeResult = new Promise<string>(resolve => { release = () => resolve('finished') })
  const signal = new AbortController().signal
  const active = slots.run(signal, () => activeResult)
  const cancellation = new AbortController()
  const executed: number[] = []
  const run = (index: number, jobSignal = signal) => slots.run(jobSignal, async () => { executed.push(index) })
  const cancelled = run(0, cancellation.signal)
  const waiting = Array.from({ length: maxPendingJobs - 1 }, (_, index) => run(index + 1))
  const waitingResults = Promise.allSettled([cancelled, ...waiting])
  let replacement: Promise<void> | undefined
  try {
    await expect(run(maxPendingJobs)).rejects.toMatchObject({ status: 503, code: 'renderer.busy' })
    const reason = new Error('Requester cancelled')
    cancellation.abort(reason)
    await expect(cancelled).rejects.toBe(reason)
    replacement = run(maxPendingJobs)
    await expect(run(maxPendingJobs + 1)).rejects.toMatchObject({ status: 503, code: 'renderer.busy' })
    expect(executed).toEqual([])
  } finally {
    release()
    await Promise.allSettled([active, waitingResults, replacement])
  }
  await expect(active).resolves.toBe('finished')
  await expect(Promise.all(waiting)).resolves.toHaveLength(maxPendingJobs - 1)
  await expect(replacement).resolves.toBeUndefined()
  expect(executed).toEqual(Array.from({ length: maxPendingJobs }, (_, index) => index + 1))
  await expect(run(maxPendingJobs + 1)).resolves.toBeUndefined()
})
