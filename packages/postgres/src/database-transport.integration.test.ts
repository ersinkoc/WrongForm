import { runCoreMigrations } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { PostgresJobQueue, postgresDriver, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './runtime.js'

const databaseUrl = process.env.WRONGFORM_TEST_TLS_DATABASE

test.runIf(databaseUrl !== undefined)('runs migrations, jobs and notifications over verified PostgreSQL TLS', async () => {
  const url = databaseUrl ?? expect.unreachable('Expected the TLS database fixture')
  const pool = postgresDriver({ url, max: 1 })
  const queue = new PostgresJobQueue(url, () => {})
  try {
    await runCoreMigrations(pool)
    await queue.start()
    await queue.ensureQueue('wrongform-tls-fixture')
    await expect(queue.send('wrongform-tls-fixture', {}, { singletonKey: 'fixture' })).resolves.toEqual(expect.any(String))
    const wake = vi.fn()
    const receive = vi.fn()
    const stopEvents = await postgresOutboxSubscriber(url)(wake)
    try {
      const stopNotifications = await postgresRealtimeSubscriber(url).notifications(receive, () => {})
      try {
        await pool.query("SELECT pg_notify('wf_outbox', 'test'), pg_notify('wf_notifications', 'fixture')")
        await vi.waitFor(() => {
          expect(wake).toHaveBeenCalled()
          expect(receive).toHaveBeenCalledWith('fixture')
        })
        const [connections] = await pool.query(`
          SELECT count(*) FILTER (WHERE ssl)::int AS encrypted, count(*) FILTER (WHERE NOT ssl)::int AS clear
          FROM pg_stat_activity JOIN pg_stat_ssl USING (pid)
          WHERE datname = current_database() AND backend_type = 'client backend'
        `)
        expect(connections?.encrypted).toBeGreaterThanOrEqual(4)
        expect(connections?.clear).toBe(0)
      } finally { await stopNotifications() }
    } finally { await stopEvents() }
  } finally { try { await queue.close() } finally { await pool.close() } }
}, 20_000)

test.runIf(databaseUrl !== undefined)('rejects a wrong hostname or trust root in each PostgreSQL adapter', async () => {
  const url = new URL(databaseUrl ?? expect.unreachable('Expected the TLS database fixture'))
  const wrongName = new URL(url)
  wrongName.hostname = '127.0.0.1'
  const root = process.env.WRONGFORM_TEST_TLS_WRONG_CA ?? expect.unreachable('Expected the unrelated test CA')
  const wrongRoot = new URL(url)
  wrongRoot.searchParams.set('sslrootcert', root)
  for (const [invalid, code] of [
    [wrongName, 'ERR_TLS_CERT_ALTNAME_INVALID'], [wrongRoot, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'],
  ] as const) {
    const pool = postgresDriver({ url: invalid.href, max: 1 })
    const queue = new PostgresJobQueue(invalid.href, () => {})
    try {
      await expect(pool.query('SELECT 1')).rejects.toMatchObject({ code })
      await expect(queue.start()).rejects.toMatchObject({ code })
      await expect(postgresOutboxSubscriber(invalid.href)(() => {})).rejects.toMatchObject({ code })
    } finally { try { await queue.close() } finally { await pool.close() } }
  }
}, 20_000)
