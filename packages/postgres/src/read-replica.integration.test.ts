import { createDatabasePools, newId } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { postgresDriver } from './runtime.js'

const primaryUrl = process.env.WRONGFORM_TEST_REPLICA_PRIMARY
const standbyUrl = process.env.WRONGFORM_TEST_REPLICA_STANDBY

test.runIf(process.env.WRONGFORM_PHYSICAL_REPLICA_TEST === '1')('uses a matching physical standby with tenant scope and returns to primary when replay is stale', async () => {
  if (!primaryUrl || !standbyUrl) expect.unreachable('The disposable physical replica endpoints are required')
  const primary = postgresDriver({ url: primaryUrl, max: 1 })
  const standby = postgresDriver({ url: standbyUrl, max: 1 })
  const appUrl = new URL(primaryUrl)
  const readUrl = new URL(standbyUrl)
  appUrl.username = 'wrongform_app'
  readUrl.username = 'wrongform_app'
  const database = await createDatabasePools({ url: appUrl.href, readUrl: readUrl.href, poolSize: 1 }, postgresDriver)
  const readReplica = database.withTenantReplica ?? expect.unreachable('The replica pool was not configured')
  const own = newId('tnt')
  const other = newId('tnt')
  let paused = false
  try {
    await primary.query(`INSERT INTO public.replica_fixture (tenant_id, label) VALUES ($1,'own'), ($2,'other')`, [own, other])
    const select = `SELECT label, pg_is_in_recovery() AS standby,
      current_setting('transaction_read_only') AS read_only FROM public.replica_fixture ORDER BY label`
    const read = () => readReplica(own, tx => tx.query(select))
    const readCurrent = () => readReplica(own, tx => tx.query(select), { requireCurrent: true })
    await expect.poll(read, { timeout: 5000 }).toEqual({ value: [{ label: 'own', standby: true, read_only: 'on' }] })
    await expect.poll(readCurrent, { timeout: 5000 }).toEqual({ value: [{ label: 'own', standby: true, read_only: 'on' }] })
    await expect(readReplica(own, tx => tx.query('CREATE TEMP TABLE replica_write_attempt (id int)')))
      .rejects.toMatchObject({ code: '25006' })

    await standby.query('SELECT pg_wal_replay_pause()')
    paused = true
    await expect.poll(() => standby.query('SELECT pg_get_wal_replay_pause_state() AS state'))
      .toEqual([{ state: 'paused' }])
    await primary.query(`INSERT INTO public.replica_fixture (tenant_id, label) VALUES ($1,'new')`, [own])
    expect(await readCurrent()).toBeNull()
    await expect.poll(read, { timeout: 15000, interval: 200 }).toBeNull()
    expect(await database.withTenant(own, tx => tx.query(select))).toEqual([
      { label: 'new', standby: false, read_only: 'off' }, { label: 'own', standby: false, read_only: 'off' },
    ])

    await standby.query('SELECT pg_wal_replay_resume()')
    paused = false
    await expect.poll(readCurrent, { timeout: 5000 }).toEqual({ value: [
      { label: 'new', standby: true, read_only: 'on' }, { label: 'own', standby: true, read_only: 'on' },
    ] })
  } finally {
    try { if (paused) await standby.query('SELECT pg_wal_replay_resume()') }
    finally { await Promise.all([database.close(), primary.close(), standby.close()]) }
  }
}, 30000)
