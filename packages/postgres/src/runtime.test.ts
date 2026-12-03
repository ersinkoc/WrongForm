import { expect, test, vi } from 'vitest'

vi.mock('drizzle-orm', () => { throw new Error('The SQL schema library is unnecessary at runtime') })
vi.mock('drizzle-orm/pg-core', () => { throw new Error('The SQL table descriptions are unnecessary at runtime') })

test('loads the PostgreSQL driver and job queue without the schema library', async () => {
  const runtime = await import('./runtime.js')
  expect(typeof runtime.postgresDriver).toBe('function')
  expect(typeof runtime.PostgresJobQueue).toBe('function')
  expect(typeof runtime.postgresOutboxSubscriber).toBe('function')
  expect(typeof runtime.postgresRealtimeSubscriber).toBe('function')
})
