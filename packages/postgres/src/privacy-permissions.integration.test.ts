import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import { createHttpApp, createLegalHoldManagementRoutes, createLocalStorage, createPrivacyDownloadRoutes, createPrivacyErasureRoutes,
  createPrivacyRequestRoutes, createSessionAuthenticator, createTenantRetentionPolicyRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const privacy = '/gdpr-requests'
const holds = '/tenant/legal-holds'
const retention = '/tenant/retention-policy'
const roleKeys = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const identity = v.object({ id: v.string() })
const archiveLink = v.object({ url: v.string() })

function revision(response: Response) {
  return response.headers.get('etag') ?? expect.unreachable('Expected the current revision')
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces privacy, legal hold and retention permissions for every default role in both organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['outbox'])
    const masterKey = Buffer.alloc(32, 171)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const users = await Promise.all(roleKeys.map(async key => {
      const id = newId('usr')
      await pool.query('INSERT INTO core.users (id, name, email) VALUES ($1,$2,$3)', [id, key, key + '@example.test'])
      return { id, key }
    }))
    const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('private-fixture', 'Privacy fixture', '{}')")
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-privacy-roles-'))
    const storage = { name: 'local', driver: createLocalStorage(directory) }
    try {
      const kernel = await createWrongformKernel({ directory, database, plugins: [], secretKeys, hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const secrets = kernel.secrets ?? expect.unreachable('Expected the organization secret store')
        const sessions = createIdentitySessions(database, { masterKey })
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [
            ...createPrivacyRequestRoutes(kernel, masterKey, secrets), ...createPrivacyErasureRoutes(kernel, masterKey, secrets),
            ...createPrivacyDownloadRoutes({ kernel, storage, masterKey, publicUrl }), ...createLegalHoldManagementRoutes(kernel),
            ...createTenantRetentionPolicyRoutes(kernel, 365),
          ],
        })
        async function openSession(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          return async (path: string, expected: number, method = 'GET', body?: object, extra?: Record<string, string>) => {
            const response = await app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...extra },
              ...(body && { body: JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(expected)
            return response
          }
        }
        const openPrivacyRequest = (kind: 'export' | 'erase', organization: string) =>
          ({ kind, email: kind + '-' + organization + '@example.test' })
        async function seedOrganization(slug: string, minimumDays: number) {
          const tenantId = newId('tnt')
          const workspaceId = newId('ws')
          const formId = newId('frm')
          const heldForm = newId('frm')
          await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status, response_retention_min_days)
            VALUES ($1,$2,$2,'private-fixture','active',$3)`, [tenantId, slug, minimumDays])
          await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Private workspace')", [workspaceId, tenantId])
          await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
            VALUES ($1,$3,$4,'Fixture form','fixture','draft',$5::jsonb,$6),($2,$3,$4,'Held form','held','draft',$5::jsonb,$6)`,
          [formId, heldForm, tenantId, workspaceId, emptySchema('en'), owner.id])
          for (const { id, key } of users) {
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, key, systemRolePermissions[key]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, id, roleId])
          }
          const request = await openSession(owner.id, tenantId)
          const erasure = identity.parse(await (await request(privacy, 201, 'POST', openPrivacyRequest('erase', slug),
            { 'Idempotency-Key': 'recorded-erasure' })).json())
          const recording = identity.parse(await (await request(privacy, 201, 'POST', openPrivacyRequest('export', slug),
            { 'Idempotency-Key': 'completed-export' })).json())
          const fileId = newId('fil')
          const storageKey = `t/${tenantId}/2026/12/${fileId}`
          // A valid empty ZIP has only an end-of-central-directory record and an optional comment.
          const archive = Buffer.concat([Buffer.from('504b0506' + '00'.repeat(16), 'hex'), Buffer.from([slug.length, 0]), Buffer.from(slug)])
          await storage.driver.put(storageKey, new Response(archive).body ?? expect.unreachable(), { size: archive.length, mime: 'application/zip' })
          await database.withTenant(tenantId, async tx => {
            await tx.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,expires_at)
              VALUES ($1,$2,'local',$3,'responses.zip','application/zip',$4,$5,'clean','gdpr',$6,now() + interval '1 hour')`,
            [fileId, tenantId, storageKey, archive.length, createHash('sha256').update(archive).digest('hex'), recording.id])
            await tx.query(`UPDATE core.gdpr_requests SET status = 'completed', completed_at = now(), result_file_id = $3
              WHERE tenant_id = $1 AND id = $2`, [tenantId, recording.id, fileId])
          })
          const exportPath = `${privacy}/${recording.id}`
          const { url } = archiveLink.parse(await (await request(exportPath + '/url', 200)).json())
          const hold = await request(holds, 201, 'POST', { subjectType: 'form', subjectId: heldForm, reason: 'Private reason for ' + slug })
          const holdId = identity.parse(await hold.json()).id
          const erasePath = `${privacy}/${erasure.id}`
          return { tenantId, request, formId, slug, minimumDays, archiveId: recording.id, exportPath, erasePath, archive, archivePath: url.slice('/api/v1'.length),
            holdId, holdTag: revision(hold), retentionTag: revision(await request(retention, 200)),
            eraseTag: revision(await request(erasePath + '/erase-scope', 200)) }
        }
        const north = await seedOrganization('north-private', 35)
        const south = await seedOrganization('south-private', 65)
        for (const { id, key } of users) {
          const manage = key === 'owner' || key === 'admin'
          const local = manage ? 200 : 403
          const foreign = manage ? 404 : 403
          for (const [current, other] of [[north, south], [south, north]] as const) {
            const request = key === 'owner' ? current.request : await openSession(id, current.tenantId)
            const privacyList = await request(privacy, local)
            const holdList = await request(holds, local)
            await request(current.exportPath + '/url', local)
            const download = await request(current.archivePath, local)
            const content = await request(current.exportPath + '/content', local)
            await request(current.exportPath + '/content', local, 'HEAD')
            const hold = await request(`${holds}/${current.holdId}`, local)
            const scope = await request(current.erasePath + '/erase-scope', local)
            await request(other.exportPath + '/url', foreign)
            await request(other.archivePath, foreign)
            await request(other.exportPath + '/content', foreign)
            await request(other.exportPath + '/content', foreign, 'HEAD')
            await request(other.exportPath + '/prepare', foreign, 'POST')
            await request(other.erasePath + '/erase-scope', foreign)
            await request(other.erasePath + '/erase', foreign, 'POST', undefined, { 'If-Match': other.eraseTag })
            await request(`${holds}/${other.holdId}`, foreign)
            await request(`${holds}/${other.holdId}/release`, foreign, 'POST', undefined, { 'If-Match': other.holdTag })
            const reason = 'Review hold for ' + key
            await request(holds, foreign, 'POST', { subjectType: 'form', subjectId: other.formId, reason })
            const newHold = await request(holds, manage ? 201 : 403, 'POST', { subjectType: 'form', subjectId: current.formId, reason })
            const recorded = await request(privacy, manage ? 201 : 403, 'POST', openPrivacyRequest('export', current.slug),
              { 'Idempotency-Key': 'export-' + key })
            const recordedErase = await request(privacy, manage ? 201 : 403, 'POST', openPrivacyRequest('erase', current.slug),
              { 'Idempotency-Key': 'erasure-' + key })
            if (manage) {
              const privacyPage = await privacyList.text()
              const items = v.object({ items: v.array(identity) }).parse(JSON.parse(privacyPage)).items
              expect(items).toContainEqual({ id: current.archiveId })
              expect(items).not.toContainEqual({ id: other.archiveId })
              expect(privacyPage).not.toContain('@example.test')
              const holdPage = await holdList.text()
              const summary = v.object({ items: v.array(identity) }).parse(JSON.parse(holdPage)).items
              expect(summary).toEqual([{ id: current.holdId }])
              expect(holdPage).not.toContain('Private reason')
              expect(await hold.json()).toMatchObject({ reason: 'Private reason for ' + current.slug })
              expect(Buffer.from(await download.arrayBuffer())).toEqual(current.archive)
              expect(Buffer.from(await content.arrayBuffer())).toEqual(current.archive)
              expect(await scope.json()).toEqual({ count: 0, resume: false })
              const { id: requestId } = identity.parse(await recorded.json())
              const queued = await request(`${privacy}/${requestId}/prepare`, 202, 'POST')
              expect(await queued.json()).toMatchObject({ status: 'processing' })
              const { id: erasureId } = identity.parse(await recordedErase.json())
              const reviewed = await request(`${privacy}/${erasureId}/erase-scope`, 200)
              expect(await reviewed.json()).toEqual({ count: 0, resume: false })
              const approved = await request(`${privacy}/${erasureId}/erase`, 202, 'POST', undefined, { 'If-Match': revision(reviewed) })
              expect(await approved.json()).toMatchObject({ status: 'processing' })
              const { id: newHoldId } = identity.parse(await newHold.json())
              const released = await request(`${holds}/${newHoldId}/release`, 200, 'POST', undefined, { 'If-Match': revision(newHold) })
              expect(await released.json()).toMatchObject({ releasedBy: id })
            } else {
              await request(current.exportPath + '/prepare', 403, 'POST')
              await request(current.erasePath + '/erase', 403, 'POST', undefined, { 'If-Match': current.eraseTag })
              await request(`${holds}/${current.holdId}/release`, 403, 'POST', undefined, { 'If-Match': current.holdTag })
            }
            const policy = await request(retention, key === 'owner' ? 200 : 403)
            const input = { minimumDays: current.minimumDays + 15 }
            if (key === 'owner') {
              expect(await policy.json()).toEqual({ minimumDays: current.minimumDays, maximumNewRuleDays: 365 })
              await request(retention, 409, 'PUT', input, { 'If-Match': other.retentionTag })
              const update = await request(retention, 200, 'PUT', input, { 'If-Match': revision(policy) })
              expect(await update.json()).toMatchObject(input)
            } else {
              await request(retention, 403, 'PUT', input, { 'If-Match': current.retentionTag })
            }
          }
        }
        const changes = await pool.query(`SELECT tenant_id AS "tenantId", data FROM core.audit_log
          WHERE action = 'tenant.response_retention_policy_updated' ORDER BY tenant_id`)
        expect(changes).toHaveLength(2)
        for (const { tenantId, minimumDays } of [north, south]) {
          expect(changes).toContainEqual({ tenantId, data: { previousMinimumDays: minimumDays, minimumDays: minimumDays + 15 } })
        }
        expect(await pool.query('SELECT count(*)::int AS count FROM core.gdpr_erase_targets')).toEqual([{ count: 0 }])
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, 25_000)
