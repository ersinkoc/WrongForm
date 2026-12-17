import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { EventCatalog, EventConsumers, EventProcessor, newId, Outbox, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { registerSlackDelivery } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the Slack secret from the authority database and acknowledges a valid event once',
  { timeout: 45_000 }, async () => {
    await withTestDatabase(async ({ pool: source }) => withTestDatabase(async ({ pool: target }) => {
      const tenantId = newId('tnt')
      const configuration = { submissionNotices: true }
      const manifest = v.record(v.unknown()).parse(JSON.parse(
        await readFile(new URL('../../../plugins/notify-slack/dist/plugin.json', import.meta.url), 'utf8'),
      ))
      async function seed(pool: DatabasePool) {
        await runCoreMigrations(pool)
        await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('slack-fixture', 'Slack fixture', '{}')")
        await pool.query(`
          INSERT INTO core.tenants (id, slug, name, status, plan_id)
          VALUES ($1, 'slack-fixture', 'Slack fixture', 'active', 'slack-fixture')
        `, [tenantId])
      }
      await seed(source)
      await seed(target)
      await source.query(`
        INSERT INTO core.plugin_installations (plugin_id, package_name, version, trust, manifest, status, approved_permissions)
        VALUES ('notify-slack', '@wrongform/plugin-notify-slack', '0.1.0', 'core', $1::jsonb, 'installed', ARRAY['network:hooks.slack.com','secrets'])
      `, [manifest])
      await source.query(`
        INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled, config) VALUES ($1, 'notify-slack', true, $2::jsonb)
      `, [tenantId, configuration])

      const primary = identityDatabase(source)
      const catalog = await primary.withTenant(tenantId, sql => sql.query(
        "SELECT secrets FROM core.tenant_plugin_catalog WHERE id = 'notify-slack'",
      ))
      expect(catalog).toEqual([{ secrets: [{ name: 'webhook-url', label: { en: 'Slack incoming webhook URL', tr: 'Slack webhook adresi' } }] }])
      const targetDatabase = identityDatabase(target)
      const keyRing = new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 127) }])
      const secrets = new SecretStore(primary, keyRing)
      const credential = { tenantId, owner: 'notify-slack', name: 'webhook-url' }
      const webhookUrl = 'https://hooks.slack.com/services/TTEST/BTEST/fixture_token'
      await secrets.put(credential, webhookUrl)
      await new SecretStore(targetDatabase, keyRing).put(credential, 'https://hooks.slack.com/services/TTEST/BTEST/wrong_fixture_token')

      const consumers = new EventConsumers()
      const channel = {
        pluginId: 'notify-slack', name: 'channel', fullName: 'notify-slack/channel',
        configSchema: v.strictObject({ webhookUrl: v.string().min(1) }), recipientSchema: v.literal('channel'),
        send: vi.fn(async () => ({})),
      }
      registerSlackDelivery({ consumers, secrets, provider: () => channel })
      const processor = new EventProcessor(new Outbox(targetDatabase, new EventCatalog()), consumers, undefined, primary)
      const submissionId = newId('sub')
      const event = {
        id: newId('evt'), type: 'submission.created', version: 1, tenantId, occurredAt: new Date().toISOString(),
        actor: { type: 'respondent', id: null }, subject: { type: 'submission', id: submissionId },
        data: { number: 8, formId: newId('frm'), versionId: newId('fv'), values: { answer: 'private-test-answer' }, meta: {} },
        correlationId: 'slack-test',
      }
      const consumer = 'core.notify-slack-submission'
      expect(await processor.consume(consumer, event)).toBe('consumed')
      expect(await processor.consume(consumer, event)).toBe('duplicate')
      expect(channel.send).toHaveBeenCalledExactlyOnceWith({
        to: 'channel', locale: 'en', template: 'submission-created', data: { submissionId, number: 8 },
      }, { webhookUrl }, { tenantId, signal: expect.any(AbortSignal) })

      await source.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'notify-slack'", [tenantId])
      expect(await processor.consume(consumer, { ...event, id: newId('evt') })).toBe('consumed')
      expect(channel.send).toHaveBeenCalledTimes(1)
    }))
  })
