import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createPaymentIntentStore } from '@wrongform/server'
import { expect, test } from 'vitest'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { postgresDriver } from './runtime.js'

const reference = 'tenant-activation'

function roleUrl(connection: string, role: string) {
  const url = new URL(connection)
  url.username = role
  return url.href
}

test.runIf(process.env.WRONGFORM_DEDICATED_DATABASE_TEST === '1')('activates only a verified offline tenant copy and preserves a live target on retry', { timeout: 90_000 }, async () => {
  const primaryUrl = process.env.WRONGFORM_TEST_PRIMARY_ACTIVATION_DATABASE ?? expect.unreachable('Expected the disposable primary database')
  const targetUrl = process.env.WRONGFORM_TEST_DEDICATED_ACTIVATION_DATABASE ?? expect.unreachable('Expected the disposable target database')
  const primary = postgresDriver({ url: primaryUrl, max: 1 })
  const target = postgresDriver({ url: targetUrl, max: 1 })
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-offline-assignment-'))
  try {
    await Promise.all([runCoreMigrations(primary), runCoreMigrations(target)])
    const tenantId = newId('tnt')
    const workspaceId = newId('ws')
    const formId = newId('frm')
    const settings = join(directory, 'config.json')
    await writeFile(settings, JSON.stringify({
      publicUrl: 'https://activation.example.test', masterKey: Buffer.alloc(32, 63).toString('base64'),
      database: { url: roleUrl(primaryUrl, 'wrongform_app'), platformUrl: roleUrl(primaryUrl, 'wrongform_platform') },
      databaseTargets: { [reference]: { installationUrl: targetUrl, url: roleUrl(targetUrl, 'wrongform_app'),
        platformUrl: roleUrl(targetUrl, 'wrongform_platform') } }, storage: { default: 'local' },
    }))
    await primary.query("INSERT INTO core.plans (id,name,limits) VALUES ('activation-test','Fixture','{}')")
    await primary.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'activation-tenant','Fixture','activation-test','active')", [tenantId])
    await primary.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Fixture workspace')", [workspaceId, tenantId])
    await primary.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'activation-form','Activation fixture','draft',$4,'fixture')`, [formId, tenantId, workspaceId, emptySchema('en')])
    const intents = createPaymentIntentStore(new SecretKeyRing(1, [{ version: 1, key: new Uint8Array(32).fill(63) }]))
    const paymentScope = { tenantId, formId, formVersionId: newId('fv'), sessionId: newId('rs'), providerBinding: 'a'.repeat(64) }
    const quote = {
      fieldId: 'nd_01', fieldPath: ['fee'], provider: 'payment-fixture/fixture', mode: 'capture',
      amountMinor: 1250, currency: 'EUR', description: 'Application fee',
    } as const
    const checkout = {
      providerIntentId: 'provider-move-fixture', client: { kind: 'secret', value: 'checkout-move-fixture' },
      expiresAt: new Date(Date.now() + 120_000),
    } as const
    const intent = await primary.transaction(async tx => {
      const claim = await intents.claim(tx, paymentScope, quote)
      if (claim.kind !== 'claimed') expect.unreachable('Expected a new reservation')
      return intents.complete(tx, paymentScope, quote, claim, checkout)
    }) ?? expect.unreachable('Expected a ready payment intent')
    await primary.query(`INSERT INTO core.payment_provider_events (tenant_id,provider,delivery_id,payment_id,status,amount_minor,currency)
      VALUES ($1,$2,'evt_move_fixture',$3,'captured',$4,$5)`, [tenantId, quote.provider, intent.id, quote.amountMinor, quote.currency])
    const refundId = newId('prf')
    await primary.query(`INSERT INTO core.payment_refunds
      (id,tenant_id,payment_id,request_key_hash,requested_minor,amount_minor,currency,status,provider_refund_id)
      VALUES ($1,$2,$3,repeat('b',64),500,500,$4,'succeeded','refund-move-fixture')`, [refundId, tenantId, intent.id, quote.currency])
    const command = (name: string, ...args: string[]) => runInstallationCli([
      'tenant-database', name, '--config-file', settings, '--tenant', tenantId, '--target', reference, ...args,
    ])
    const activate = () => command('activate', '--offline')
    const placement = () => primary.query('SELECT db_target FROM core.tenants WHERE id = $1', [tenantId])
    const status = () => target.query('SELECT status FROM core.tenants WHERE id = $1', [tenantId])
    const audit = () => primary.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND action = 'tenant.database_assigned'", [tenantId])
    const reservation = await command('reserve')
    expect(reservation.code, reservation.stderr).toBe(0)
    const unstaged = await activate()
    expect(unstaged.code).not.toBe(0)
    expect(unstaged.stderr).toContain('db.tenant_move_target_data_conflict')
    expect(await placement()).toEqual([{ db_target: 'shared' }])
    const copied = await command('copy-all', '--offline')
    expect(copied.code, copied.stderr).toBe(0)
    expect((await command('activate')).code).not.toBe(0)
    const extra = newId('ws')
    await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Unexpected fixture workspace')", [extra, tenantId])
    const divergent = await activate()
    expect(divergent.code).not.toBe(0)
    expect(divergent.stderr).toContain('core.workspaces')
    expect(await placement()).toEqual([{ db_target: 'shared' }])
    expect(await status()).toEqual([{ status: 'suspended' }])
    expect(await audit()).toEqual([])
    await target.query('DELETE FROM core.workspaces WHERE tenant_id = $1 AND id = $2', [tenantId, extra])
    const activated = await activate()
    expect(activated.code, activated.stderr).toBe(0)
    expect(JSON.parse(activated.stdout)).toEqual({ tenantId, reference, changed: true })
    expect(await placement()).toEqual([{ db_target: 'dedicated:' + reference }])
    expect(await status()).toEqual([{ status: 'active' }])
    expect(await audit()).toEqual([{ data: { reference } }])
    await expect(target.transaction(tx => intents.claim(tx, paymentScope, quote))).resolves.toEqual(intent)
    expect(await target.query('SELECT delivery_id, status FROM core.payment_provider_events WHERE tenant_id = $1 AND payment_id = $2', [tenantId, intent.id]))
      .toEqual([{ delivery_id: 'evt_move_fixture', status: 'captured' }])
    expect(await target.query('SELECT id, status FROM core.payment_refunds WHERE tenant_id = $1 AND payment_id = $2', [tenantId, intent.id]))
      .toEqual([{ id: refundId, status: 'succeeded' }])
    await target.query("UPDATE core.forms SET title = 'Live target change' WHERE tenant_id = $1 AND id = $2", [tenantId, formId])
    const repeated = await activate()
    expect(repeated.code, repeated.stderr).toBe(0)
    expect(JSON.parse(repeated.stdout)).toEqual({ tenantId, reference, changed: false })
    expect(await target.query('SELECT title FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])).toEqual([{ title: 'Live target change' }])
    expect(await primary.query('SELECT title FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])).toEqual([{ title: 'Activation fixture' }])
    expect(await audit()).toEqual([{ data: { reference } }])
  } finally { await Promise.all([primary.close(), target.close(), rm(directory, { recursive: true, force: true })]) }
})
