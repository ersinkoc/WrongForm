import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, runCoreMigrations } from '@wrongform/kernel'
import { createFormLinkRoutes, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const resultSchema = v.object({ items: v.array(v.object({
  link: v.object({ id: v.string(), recipient: v.object({ email: v.string(), name: v.string().optional() }) }),
  url: v.string().nullable(), delivery: v.string(),
})) })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('creates CSV and JSON personal links atomically and reports optional email delivery once', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [origin])
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing tenant authorizer')
      let ready = false
      const delivery: { readonly email: string; readonly url: string }[] = []
      const persistedLinks = () => pool.query("SELECT id FROM core.access_links WHERE tenant_id = $1 AND form_id = $2 AND kind = 'personal'", [tenantId, formId])
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions: createIdentitySessions(database, { masterKey }), resolvePermissions }) },
        routes: createFormLinkRoutes(kernel, 'http://internal.example.test', {
          async ready() { return ready },
          notify: { async send(message) {
            const email = v.string().parse(message.to)
            const url = v.string().parse(message.data.url)
            expect(message).toMatchObject({ template: 'form-link', data: { formTitle: 'Realtime form' } })
            expect(await persistedLinks()).toHaveLength(2)
            delivery.push({ email, url })
            if (email === 'second@example.test') throw new Error('Synthetic SMTP failure')
            return {}
          } },
        }),
      })
      const endpoint = '/api/v1/forms/' + formId + '/links'
      const request = (path: string, method: 'GET' | 'POST', body?: object, key?: string) => app.fetch(new Request(origin + path, {
        method, headers: { cookie, 'X-WF-CSRF': csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...(key && { 'Idempotency-Key': key }) },
        ...(body && { body: JSON.stringify(body) }),
      }))
      const bulk = (body: object, key?: string) => request(endpoint + '/bulk', 'POST', body, key)
      expect((await bulk({ recipients: [{ email: 'person@example.test' }] })).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'links:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const publicLink = await request(endpoint, 'GET')
      expect(await publicLink.json()).toMatchObject({ items: [
        { publicUrl: origin + '/f/realtime-test/realtime-form' },
      ] })

      const content = { csv: '\uFEFFemail,name\r\nFirst@example.test,"Taylor, ""T."" Green"\r\nsecond@example.test,Sam\r\n', sendEmail: true }
      expect((await bulk(content, 'initial-bulk')).status).toBe(503)
      expect(await persistedLinks()).toEqual([])
      ready = true
      expect((await bulk({ csv: 'email,name\nok@example.test,Taylor\nbad,Invalid' })).status).toBe(422)
      expect((await bulk({ recipients: [{ email: 'same@example.test' }, { email: 'Same@example.test' }] })).status).toBe(422)
      expect((await bulk({ csv: 'email,name\no@example.test,"unterminated' })).status).toBe(422)
      expect(await persistedLinks()).toEqual([])

      const first = await bulk(content, 'initial-bulk')
      expect(first.status).toBe(201)
      expect(first.headers.get('cache-control')).toBe('no-store')
      const issued = resultSchema.parse(await first.json()).items
      expect(issued.map(item => item.link.recipient)).toEqual([
        { email: 'first@example.test', name: 'Taylor, "T." Green' }, { email: 'second@example.test', name: 'Sam' },
      ])
      expect(issued.map(item => item.delivery)).toEqual(['sent', 'failed'])
      expect(issued.map(item => item.url)).toEqual([expect.stringMatching(/^https:\/\/forms\.example\.test\/l\/[A-Za-z0-9_-]{43}$/u),
        expect.stringMatching(/^https:\/\/forms\.example\.test\/l\/[A-Za-z0-9_-]{43}$/u)])
      expect(delivery).toEqual(expect.arrayContaining(issued.map(item => ({ email: item.link.recipient.email, url: item.url }))))

      const replay = await bulk({ recipients: issued.map(item => item.link.recipient), sendEmail: true }, 'initial-bulk')
      expect(replay.status).toBe(201)
      expect(resultSchema.parse(await replay.json()).items).toEqual(issued.map(item => ({ ...item, url: null, delivery: 'replayed' })))
      expect(delivery).toHaveLength(2)
      expect(await persistedLinks()).toHaveLength(2)
      const [receipt] = await pool.query("SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = 'form.link.bulk'", [tenantId])
      expect(receipt?.response).toEqual({ ids: issued.map(item => item.link.id) })

      const json = await bulk({ recipients: [{ email: 'third@example.test' }, { email: 'fourth@example.test' }], maxSubmissions: 6 })
      expect(json.status).toBe(201)
      expect(await json.json()).toMatchObject({ items: [{ link: { maxSubmissions: 6 }, delivery: 'not_requested' },
        { link: { maxSubmissions: 6 }, delivery: 'not_requested' }] })
      expect(delivery).toHaveLength(2)
      expect(await persistedLinks()).toHaveLength(4)
    } finally { await kernel.stop() }
  })
})
