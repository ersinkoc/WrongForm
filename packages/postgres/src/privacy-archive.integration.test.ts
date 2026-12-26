import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { createIdentitySessions, createWrongformKernel, emptySchema, migrateSchema, newId, ResponseKeyRing, runCoreMigrations, SecretKeyRing, TenantResponseKeyStore, WfError } from '@wrongform/kernel'
import type { DatabasePool, SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import { createFileAccessRoutes, createHttpApp, createLocalStorage, createPrivacyDownloadRoutes, createPrivacyExportJob, createPrivacyRequestRoutes, createProtectedFileContent, createProtectedResponseValues, createSessionAuthenticator, renderPrivacyExport, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const installation = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.2.0', trust: 'core' } as const
const sample = 'Matching response attachment'
const digest = createHash('sha256').update(sample).digest('hex')

function entries(bytes: Buffer) {
  const end = bytes.length - 22
  expect(bytes.readUInt32LE(end)).toBe(0x06054b50)
  const count = bytes.readUInt16LE(end + 10)
  let offset = bytes.readUInt32LE(end + 16)
  const contents = new Map<string, string>()
  for (let index = 0; index < count; index++) {
    expect(bytes.readUInt32LE(offset)).toBe(0x02014b50)
    const nameSize = bytes.readUInt16LE(offset + 28)
    const local = bytes.readUInt32LE(offset + 42)
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameSize)
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
    const stored = bytes.subarray(start, start + bytes.readUInt32LE(offset + 20))
    contents.set(name, (bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(stored) : stored).toString('utf8'))
    offset += 46 + nameSize + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32)
  }
  return contents
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['shared', 'assigned'] as const)(
  'produces private JSON and verified attachments for matching responses on the %s database', { timeout: 55_000 }, async mode => {
    await withTestDatabase(async ({ pool: source }) => {
      if (mode === 'shared') await exercisePrivacyArchive(source, source)
      else await withTestDatabase(async ({ pool }) => exercisePrivacyArchive(pool, source))
    })
  })

async function exercisePrivacyArchive(pool: DatabasePool, source: DatabasePool) {
  await runCoreMigrations(source)
  const masterKey = Buffer.alloc(32, 131)
  const { database: primary, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
  const reference = 'privacy-archive'
  const assignment = pool === source ? undefined : { primary, tenantId, reference }
  const assign = (value: string) => source.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [tenantId, value])
  if (assignment) {
    await runCoreMigrations(pool)
    const [form] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspace = typeof form?.workspace_id === 'string' ? form.workspace_id : expect.unreachable('Expected the workspace')
    await assign('dedicated:' + reference)
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    await pool.query('INSERT INTO core.dedicated_database_owner (tenant_id, target_ref) VALUES ($1,$2)', [tenantId, reference])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture')`, [formId, tenantId, workspace, emptySchema('en')])
  }
  const database = assignment ? identityDatabase(pool) : primary
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-privacy-archive-'))
  try {
    const packages = join(directory, 'node_modules', '@wrongform')
    await mkdir(packages, { recursive: true })
    await symlink(fileURLToPath(new URL('../../../plugins/exports-core/', import.meta.url)), join(packages, 'plugin-exports-core'), 'junction')
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
      [installation.id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions: [] },
    } }))
    const kernel = await createWrongformKernel({ directory, database: primary, installationPool: source, plugins: [installation],
      secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]),
      corePackages: new Map([[installation.id, installation.package]]), hookLogger: { warn() {}, error() {} } })
    try {
      await source.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
      const version = newId('fv')
      const node = newId('nd')
      const schema = emptySchema('tr')
      const publication = { ...schema, pages: schema.pages.map(page => ({ ...page, children: [node] })), nodes: {
        [node]: { id: node, key: 'contact', type: 'core-fields/email', kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } },
      } }
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'old','{}',0,'fixture')`, [version, tenantId, formId, publication])
      const id = newId('sub')
      const unrelated = newId('sub')
      const email = 'subject@example.test'
      const values = { contact: email, free_text: 'Preserved answer', nested: { amount: 12, flags: [true, false] } }
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
        VALUES ($1,$3,$4,$5,1,$6::jsonb,'{}'), ($2,$3,$4,$5,2,'{"contact":"other@example.test"}','{}')`,
      [id, unrelated, tenantId, formId, version, values])

      const storage = { name: 'local', driver: createLocalStorage(join(directory, 'files')) }
      const bytes = new TextEncoder().encode(sample)
      async function put(key: string, value: Uint8Array) {
        return storage.driver.put(key, new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(value); controller.close() } }),
          { size: value.byteLength, mime: 'text/plain' })
      }
      const approved = newId('fil')
      const rejected = newId('fil')
      const unrelatedFile = newId('fil')
      const keyFor = (fileId: string) => `t/${tenantId}/2026/12/${fileId}`
      for (const [fileId, owner, status] of [[approved, id, 'clean'], [rejected, id, 'rejected'], [unrelatedFile, unrelated, 'clean']] as const) {
        await put(keyFor(fileId), bytes)
        await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
          VALUES ($1,$2,'local',$3,'notes.txt','text/plain',$4,$5,$6,'submission',$7)`,
        [fileId, tenantId, keyFor(fileId), bytes.byteLength, digest, status, owner])
      }
      const requestId = newId('gdr')
      const subject = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.gdpr-subject.v1', 32))
      const hash = createHmac('sha256', subject).update(JSON.stringify([tenantId, email])).digest('hex')
      await pool.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind)
        VALUES ($1,$2,'export',$3,'test','user')`, [requestId, tenantId, hash])
      const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
      await secrets.put({ tenantId, owner: 'core-gdpr', name: requestId }, email)
      const storageKey = keyFor(newId('fil'))
      const result = await renderPrivacyExport({ database, kernel, masterKey, secrets, storage, tenantId, requestId, storageKey, ...(assignment && { primary }),
        signal: new AbortController().signal })
      const raw = Buffer.from(await new Response(await storage.driver.get(storageKey)).arrayBuffer())
      expect(result).toEqual({ mime: 'application/zip', size: raw.byteLength, sha256: createHash('sha256').update(raw).digest('hex'), rowCount: 1 })
      const files = entries(raw)
      expect([...files.keys()]).toEqual(['responses.json', `attachments/1-${approved}-notes.txt`])
      expect(files.get(`attachments/1-${approved}-notes.txt`)).toBe(sample)
      expect(JSON.parse(files.get('responses.json') ?? '')).toMatchObject({ rows: [expect.objectContaining({ id, formId, versionId: version, values })] })

      await source.query("UPDATE core.roles SET permissions = ARRAY['gdpr:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(primary, { masterKey })
      const publicUrl = 'https://forms.example.test'
      let interruptCreate = false
      const content: Pick<TenantContentRouter, 'read' | 'write'> | undefined = assignment && {
        async read(id, authority, run) {
          const [tenant] = await authority.query('SELECT db_target FROM core.tenants WHERE id = $1', [id])
          return tenant?.db_target === 'dedicated:' + reference
            ? database.withTenant(id, run, { snapshot: true })
            : run(authority)
        },
        async write(id, authority, run) {
          if (interruptCreate) {
            interruptCreate = false
            throw new WfError('db.tenant_target_unavailable', 'Interrupted assigned test write')
          }
          const [tenant] = await authority.query('SELECT db_target FROM core.tenants WHERE id = $1', [id])
          return tenant?.db_target === 'dedicated:' + reference ? database.withTenant(id, run) : run(authority)
        },
      }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createPrivacyRequestRoutes(kernel, masterKey, secrets, content), ...createPrivacyDownloadRoutes({ kernel, storage, masterKey, publicUrl, ...(content && { content }) }),
          ...createFileAccessRoutes({ database, kernel, storage, masterKey, publicUrl })] })
      const read = (path: string, requester = cookie, headers: Record<string, string> = {}, method = 'GET') =>
        app.fetch(new Request(publicUrl + path, { method, headers: { cookie: requester, ...headers } }))
      const urlPath = `/api/v1/gdpr-requests/${requestId}/url`
      const contentPath = `/api/v1/gdpr-requests/${requestId}/content`
      expect((await read(urlPath)).status).toBe(404)
      expect((await read(contentPath)).status).toBe(404)
      const prepare = (id: string) => app.fetch(new Request(`https://forms.example.test/api/v1/gdpr-requests/${id}/prepare`, {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken },
      }))
      const job = createPrivacyExportJob({ database, kernel, masterKey, secrets, ...(assignment && { assignment }), storage })
      const data = { tenantId, requestId }
      expect((await prepare(newId('gdr'))).status).toBe(404)
      const prepared = await Promise.all([prepare(requestId), prepare(requestId)])
      expect(prepared.map(result => result.status)).toEqual([202, 202])
      expect(await prepared[0]?.json()).toMatchObject({ id: requestId, status: 'processing' })
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.gdpr.export_requested'", [tenantId])).toHaveLength(1)
      const handle = () => job.handle(data, new AbortController().signal)
      if (assignment) {
        const collection = '/api/v1/gdpr-requests'
        const create = () => app.fetch(new Request(publicUrl + collection, { method: 'POST',
          headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'idempotency-key': 'assigned-archive' },
          body: JSON.stringify({ kind: 'export', email }),
        }))
        interruptCreate = true
        expect((await create()).status).toBe(503)
        const canonical = () => source.query(`SELECT response->>'id' AS id FROM core.tenant_creation_requests
          WHERE tenant_id = $1 AND operation = 'gdpr.request.create'`, [tenantId])
        const [reserved] = await canonical()
        const reservedId = String(reserved?.id)
        expect(reservedId).toMatch(/^gdr_/u)
        expect(await secrets.get({ tenantId, owner: 'core-gdpr', name: reservedId })).toBe(email)
        const created = await Promise.all([create(), create()])
        expect(created.map(response => response.status)).toEqual([201, 201])
        for (const response of created) expect(await response.json()).toMatchObject({ id: reservedId })
        expect(await canonical()).toEqual([{ id: reservedId }])
        expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'gdpr.request.created'", [tenantId])).toHaveLength(1)
        expect(await source.query('SELECT id FROM core.gdpr_requests WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect(await (await read(collection)).json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: reservedId })]) })
        await assign('shared')
        await handle()
        expect(await pool.query('SELECT status, result_file_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, requestId]))
          .toEqual([{ status: 'processing', result_file_id: null }])
        await assign('dedicated:' + reference)
        expect((await prepare(reservedId)).status).toBe(202)
        const moved = createPrivacyExportJob({ database, kernel, masterKey, secrets, assignment, storage: {
          ...storage, driver: { ...storage.driver, async get(key) {
            if (key === keyFor(approved)) await assign('shared')
            return storage.driver.get(key)
          } },
        } })
        await moved.handle({ tenantId, requestId: reservedId }, new AbortController().signal)
        expect(await pool.query('SELECT status, result_file_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, reservedId]))
          .toEqual([{ status: 'processing', result_file_id: null }])
        await assign('dedicated:' + reference)
      }
      await Promise.all([handle(), handle()])
      await handle()
      const [finished] = await pool.query(`SELECT r.status, r.result_file_id AS "fileId", f.mime, f.sha256,
        f.expires_at AS "expiresAt", r.completed_at AS "completedAt", f.owner_type AS "ownerType" FROM core.gdpr_requests r
        JOIN core.files f ON f.tenant_id = r.tenant_id AND f.id = r.result_file_id AND f.owner_id = r.id
        WHERE r.tenant_id = $1 AND r.id = $2`, [tenantId, requestId])
      expect(finished).toMatchObject({ status: 'completed', fileId: expect.any(String), mime: 'application/zip', ownerType: 'gdpr',
        sha256: result.sha256, completedAt: expect.any(Date), expiresAt: expect.any(Date) })
      const { expiresAt, completedAt } = finished ?? {}
      const fileId = typeof finished?.fileId === 'string' ? finished.fileId : expect.unreachable('Expected a stored archive')
      expect(expiresAt instanceof Date && completedAt instanceof Date && expiresAt.getTime() - completedAt.getTime()).toBe(7 * 86_400_000)
      expect(await pool.query("SELECT id FROM core.files WHERE tenant_id = $1 AND owner_type = 'gdpr' AND owner_id = $2", [tenantId, requestId]))
        .toEqual([{ id: fileId }])
      expect(await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'gdpr.request.completed'", [tenantId]))
        .toEqual([{ data: { kind: 'export' } }])
      expect((await prepare(requestId)).status).toBe(202)

      const issued = await read(urlPath)
      expect(issued.status).toBe(200)
      expect(issued.headers.get('cache-control')).toBe('private, no-store')
      const link = await issued.json() as { url: string; expiresAt: string }
      const signed = new URL(link.url, publicUrl)
      expect(signed.pathname).toBe(`/api/v1/gdpr-requests/${requestId}/download`)
      expect(Date.parse(link.expiresAt)).toBeLessThanOrEqual(Date.now() + 300_000)
      const downloaded = await read(link.url)
      expect(downloaded.status).toBe(200)
      expect(downloaded.headers.get('content-type')).toBe('application/zip')
      expect(downloaded.headers.get('content-disposition')).toContain(`privacy-${requestId}.zip`)
      expect(downloaded.headers.get('cache-control')).toBe('private, no-store')
      expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(raw)
      const partial = await read(link.url, cookie, { range: 'bytes=0-3' })
      expect(partial.status).toBe(206)
      expect(partial.headers.get('content-range')).toBe(`bytes 0-3/${raw.length}`)
      expect(Buffer.from(await partial.arrayBuffer())).toEqual(raw.subarray(0, 4))
      expect((await read(signed.pathname)).status).toBe(422)
      expect((await read(link.url + '&sig=duplicate')).status).toBe(404)
      expect((await read(link.url.slice(0, -3) + '___')).status).toBe(404)
      expect((await read(`/files/${fileId}${signed.search}`, '')).status).toBe(404)
      expect((await read(link.url, '')).status).toBe(401)
      const currentContent = contentPath + '?tenant=' + tenantId
      const head = await read(currentContent, cookie, {}, 'HEAD')
      expect(head.status).toBe(200)
      expect(head.headers.get('cache-control')).toBe('private, no-store')
      expect(head.headers.get('content-disposition')).toContain(`privacy-${requestId}.zip`)
      expect(head.headers.get('content-length')).toBe(String(raw.length))
      expect(head.body).toBeNull()
      const stream = await read(currentContent)
      expect(stream.status).toBe(200)
      expect(stream.headers.get('content-type')).toBe('application/zip')
      expect(Buffer.from(await stream.arrayBuffer())).toEqual(raw)
      const range = await read(contentPath, cookie, { range: 'bytes=0-3' })
      expect(range.status).toBe(206)
      expect(range.headers.get('content-range')).toBe(`bytes 0-3/${raw.length}`)
      expect(Buffer.from(await range.arrayBuffer())).toEqual(raw.subarray(0, 4))
      expect((await read(contentPath, '')).status).toBe(401)

      const outsider = newId('usr')
      const otherTenant = newId('tnt')
      const otherRole = newId('rol')
      await source.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-privacy','Other privacy','active','realtime-test')", [otherTenant])
      await source.query("INSERT INTO core.users (id,email,name) VALUES ($1,'other-owner@example.test','Other owner')", [outsider])
      await source.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'owner','Owner',ARRAY['gdpr:manage'])", [otherRole, otherTenant])
      await source.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
        [newId('mem'), otherTenant, outsider, otherRole])
      const foreign = await sessions.issue(outsider, { mfaSatisfied: false })
      await sessions.switchTenant(foreign, otherTenant)
      const foreignCookie = sessionCookies(foreign).map(value => value.split(';', 1)[0]).join('; ')
      expect((await read(link.url, foreignCookie)).status).toBe(404)
      expect((await read(contentPath, foreignCookie)).status).toBe(404)
      expect((await read(contentPath + '?tenant=' + otherTenant)).status).toBe(404)
      expect((await read(currentContent, foreignCookie, {}, 'HEAD')).status).toBe(404)

      const revoked = newId('gdr')
      await pool.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind)
        VALUES ($1,$2,'export',$3,'test','user')`, [revoked, tenantId, hash])
      await secrets.put({ tenantId, owner: 'core-gdpr', name: revoked }, email)
      expect((await prepare(revoked)).status).toBe(202)
      const revokedDuringArchive = createPrivacyExportJob({ database, kernel, masterKey, secrets, ...(assignment && { assignment }), storage: {
        ...storage, driver: { ...storage.driver, async get(key) {
          if (key === keyFor(approved)) {
            await source.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
          }
          return storage.driver.get(key)
        } },
      } })
      await revokedDuringArchive.handle({ tenantId, requestId: revoked }, new AbortController().signal)
      expect(await pool.query('SELECT status, result_file_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, revoked]))
        .toEqual([{ status: 'failed', result_file_id: null }])
      expect((await read(link.url)).status).toBe(403)
      expect((await read(currentContent)).status).toBe(403)
      await source.query("UPDATE core.roles SET permissions = ARRAY['gdpr:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      await pool.query("UPDATE core.files SET expires_at = clock_timestamp() + INTERVAL '1 minute' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
      const nearingExpiry = await (await read(urlPath)).json() as { expiresAt: string }
      expect(Date.parse(nearingExpiry.expiresAt)).toBeLessThanOrEqual(Date.now() + 60_000)
      await pool.query("UPDATE core.files SET expires_at = clock_timestamp() - INTERVAL '1 second' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
      expect((await read(link.url)).status).toBe(404)
      expect((await read(urlPath)).status).toBe(404)
      expect((await read(currentContent)).status).toBe(404)
      expect((await read(currentContent, cookie, {}, 'HEAD')).status).toBe(404)

      const racingErasure = newId('gdr')
      await pool.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind)
        VALUES ($1,$2,'export',$3,'test','user')`, [racingErasure, tenantId, hash])
      await secrets.put({ tenantId, owner: 'core-gdpr', name: racingErasure }, email)
      expect((await prepare(racingErasure)).status).toBe(202)
      let erasureApplied = false
      const superseded = createPrivacyExportJob({ database, kernel, masterKey, secrets, ...(assignment && { assignment }), storage: {
        ...storage, driver: { ...storage.driver, async get(key) {
          if (!erasureApplied && key === keyFor(approved)) {
            erasureApplied = true
            await pool.query(`
              INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind,erase_event_id,erase_applied_at)
              VALUES ($1,$2,'erase',$3,'fixture','user',$4,clock_timestamp())
            `, [newId('gdr'), tenantId, hash, newId('evt')])
          }
          return storage.driver.get(key)
        } },
      } })
      const race = { tenantId, requestId: racingErasure }
      await expect(superseded.handle(race, new AbortController().signal)).rejects.toMatchObject({ code: 'conflict.gdpr_export_refresh' })
      expect(await pool.query('SELECT status, result_file_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, racingErasure]))
        .toEqual([{ status: 'processing', result_file_id: null }])
      await superseded.handle(race, new AbortController().signal)
      expect((await read(`/api/v1/gdpr-requests/${racingErasure}/url`)).status).toBe(200)

      const interrupted = newId('gdr')
      await pool.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind)
        VALUES ($1,$2,'export',$3,'test','user')`, [interrupted, tenantId, hash])
      await secrets.put({ tenantId, owner: 'core-gdpr', name: interrupted }, email)
      expect((await prepare(interrupted)).status).toBe(202)
      const written: string[] = []
      const failing = createPrivacyExportJob({ kernel, masterKey, secrets, ...(assignment && { assignment }),
        database: { ...database, withTenant: (id, run, options) => database.withTenant(id, tx => run({
          async query(statement, parameters) {
            if (statement.includes('INSERT INTO core.files')) throw new Error('Synthetic database interruption')
            return tx.query(statement, parameters)
          },
        }), options) },
        storage: { ...storage, driver: { ...storage.driver, async put(key, ...rest) {
          written.push(key)
          return storage.driver.put(key, ...rest)
        } } } })
      const interruptedJob = { tenantId, requestId: interrupted }
      const interruptedState = () => pool.query('SELECT status, result_file_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, interrupted])
      await expect(failing.handle(interruptedJob, new AbortController().signal)).rejects.toThrow('Synthetic database interruption')
      expect(written.length).toBeGreaterThan(0)
      for (const key of written) expect(await storage.driver.head(key)).toBeNull()
      expect(await interruptedState()).toEqual([{ status: 'processing', result_file_id: null }])
      await source.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
      await failing.markExhausted(interruptedJob)
      expect(await interruptedState()).toEqual([{ status: 'failed', result_file_id: null }])
      await source.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [tenantId])

      const privateVersion = newId('fv')
      const privateResponse = newId('sub')
      const privateAddress = 'sealed@example.test'
      const privatePublication = migrateSchema({ ...publication, nodes: { [node]: { ...publication.nodes[node], sensitive: true } } })
      if (!privatePublication.success) expect.unreachable('Expected protected publication')
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,2,$4::jsonb,'protected','{}',0,'fixture')`, [privateVersion, tenantId, formId, privatePublication.data])
      const keys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
      const protection = createProtectedResponseValues(keys)
      const protectedFile = newId('fil')
      await primary.withTenant(tenantId, async authority => {
        const insertProtected = async (tx: SqlExecutor) => {
          const sealed = await protection.seal(authority, { tenantId, submissionId: privateResponse }, privatePublication.data, { contact: privateAddress })
          expect(sealed.values).toEqual({})
          await tx.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",encrypted_values,key_version,meta,respondent_email)
            VALUES ($1,$2,$3,$4,20,$5::jsonb,$6::bytea,$7,'{}',$8)`,
          [privateResponse, tenantId, formId, privateVersion, sealed.values, sealed.encryptedValues, sealed.keyVersion, privateAddress])
          const file = { fileId: protectedFile, storageKey: keyFor(protectedFile), mime: 'text/plain', size: bytes.byteLength }
          const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } })
          const stored = await createProtectedFileContent(keys).save(authority, storage.driver, tenantId, file, body)
          if (assignment) await pool.query(`INSERT INTO core.file_key_references (tenant_id, version)
            VALUES ($1,$2)`, [tenantId, stored.contentKeyVersion])
          await tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, content_key_version, status, owner_type, owner_id)
            VALUES ($1,$2,'local',$3,'secret.txt',$4,$5,$6,$7,'clean','submission',$8)`,
          [protectedFile, tenantId, file.storageKey, file.mime, file.size, stored.sha256, stored.contentKeyVersion, privateResponse])
        }
        if (assignment) await database.withTenant(tenantId, insertProtected)
        else await insertProtected(authority)
      })
      async function preparePrivate() {
        const request = newId('gdr')
        const digest = createHmac('sha256', subject).update(JSON.stringify([tenantId, privateAddress])).digest('hex')
        await pool.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind)
          VALUES ($1,$2,'export',$3,'test','user')`, [request, tenantId, digest])
        await secrets.put({ tenantId, owner: 'core-gdpr', name: request }, privateAddress)
        expect((await prepare(request)).status).toBe(202)
        return request
      }
      const denied = await preparePrivate()
      await job.handle({ tenantId, requestId: denied }, new AbortController().signal)
      await expect(pool.query('SELECT status, result_file_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, denied]))
        .resolves.toEqual([{ status: 'failed', result_file_id: null }])
      await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read_sensitive') WHERE tenant_id = $1 AND id = $2",
        [tenantId, roleId])
      const setStorageLimit = (limit: number | null) => source.query(`UPDATE core.plans p SET limits = p.limits || jsonb_build_object('storageBytes', $2::int)
        FROM core.tenants t WHERE p.id = t.plan_id AND t.id = $1`, [tenantId, limit])
      await setStorageLimit(0)
      const overQuota = await preparePrivate()
      await job.handle({ tenantId, requestId: overQuota }, new AbortController().signal)
      expect(await pool.query('SELECT status, result_file_id FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, overQuota]))
        .toEqual([{ status: 'failed', result_file_id: null }])
      expect(await pool.query('SELECT id FROM core.files WHERE tenant_id = $1 AND owner_id = $2', [tenantId, overQuota])).toEqual([])
      await setStorageLimit(null)
      const authorized = await preparePrivate()
      await job.handle({ tenantId, requestId: authorized }, new AbortController().signal)
      await expect(pool.query('SELECT status, protected_workspaces FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2', [tenantId, authorized]))
        .resolves.toEqual([{ status: 'completed', protected_workspaces: [expect.stringMatching(/^ws_/u)] }])
      const protectedUrl = `/api/v1/gdpr-requests/${authorized}/url`
      const protectedContent = `/api/v1/gdpr-requests/${authorized}/content`
      const protectedLink: unknown = await (await read(protectedUrl)).json()
      if (typeof protectedLink !== 'object' || protectedLink === null || !('url' in protectedLink) || typeof protectedLink.url !== 'string') expect.unreachable('Expected protected archive link')
      const protectedArchive = await read(protectedLink.url)
      expect(protectedArchive.status).toBe(200)
      const protectedEntries = entries(Buffer.from(await protectedArchive.arrayBuffer()))
      expect(protectedEntries.get(`attachments/1-${protectedFile}-secret.txt`)).toBe(sample)
      expect(JSON.parse(protectedEntries.get('responses.json') ?? '')).toMatchObject({ rows: [expect.objectContaining({ id: privateResponse, values: { contact: privateAddress } })] })
      const protectedStream = await read(protectedContent)
      expect(protectedStream.status).toBe(200)
      expect(entries(Buffer.from(await protectedStream.arrayBuffer()))).toEqual(protectedEntries)
      await expect(source.query("SELECT data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 AND action = 'submission.sensitive_read'", [tenantId, authorized]))
        .resolves.toEqual([{ data: { submissionIds: [privateResponse] } }])
      await source.query("UPDATE core.roles SET permissions = array_remove(permissions, 'submissions:read_sensitive') WHERE tenant_id = $1 AND id = $2",
        [tenantId, roleId])
      expect((await read(protectedUrl)).status).toBe(403)
      expect((await read(protectedLink.url)).status).toBe(403)
      expect((await read(protectedContent)).status).toBe(403)
      expect((await read(protectedContent, cookie, {}, 'HEAD')).status).toBe(403)

      await put(keyFor(approved), new TextEncoder().encode('X'.repeat(bytes.byteLength)))
      const failedKey = keyFor(newId('fil'))
      const broken = newId('gdr')
      await pool.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind)
        VALUES ($1,$2,'export',$3,'test','user')`, [broken, tenantId, hash])
      await secrets.put({ tenantId, owner: 'core-gdpr', name: broken }, email)
      await expect(renderPrivacyExport({ database, kernel, masterKey, secrets, storage, tenantId, requestId: broken, storageKey: failedKey, ...(assignment && { primary }),
        signal: new AbortController().signal })).rejects.toThrow('Stored export attachment does not match the confirmed file')
      expect(await storage.driver.head(failedKey)).toBeNull()
    } finally { await kernel.stop() }
  } finally { await rm(directory, { recursive: true, force: true }) }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('streams an assigned archive under its current primary permissions', async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target }) => {
      await Promise.all([runCoreMigrations(source), runCoreMigrations(target)])
      const masterKey = Buffer.alloc(32, 132)
      const { database, tenantId, roleId, formId, cookie } = await seedRealtimeForm(source, masterKey)
      const [form] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspace = typeof form?.workspace_id === 'string' ? form.workspace_id : expect.unreachable('Expected the workspace')
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned-archives','Assigned archives','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned-archives','Assigned archives','assigned-archives','active')", [tenantId])
      const [requestId, fileId] = [newId('gdr'), newId('fil')]
      const bytes = Buffer.from('504b0506000000000000000000000000000000000000', 'hex')
      const storageKey = `t/${tenantId}/2026/12/${fileId}`
      const directory = await mkdtemp(join(tmpdir(), 'wrongform-assigned-privacy-archive-'))
      const kernel = await createWrongformKernel({ directory, database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const storage = { name: 'local', driver: createLocalStorage(directory) }
        await storage.driver.put(storageKey, new Response(bytes).body ?? expect.unreachable('Expected ZIP bytes'), {
          size: bytes.length, mime: 'application/zip',
        })
        const insertArchive = (pool: DatabasePool) => pool.transaction(async tx => {
          await tx.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,expires_at)
            VALUES ($1,$2,'local',$3,'privacy-fixture.zip','application/zip',$4,$5,'clean','gdpr',$6,now() + interval '1 hour')`,
          [fileId, tenantId, storageKey, bytes.length, createHash('sha256').update(bytes).digest('hex'), requestId])
          await tx.query(`INSERT INTO core.gdpr_requests (id,tenant_id,kind,subject_email_hash,requested_by,requested_by_kind,
            status,result_file_id,completed_at,protected_workspaces)
            VALUES ($1,$2,'export',repeat('c',64),'fixture','user','completed',$3,now(),ARRAY[$4::text])`, [requestId, tenantId, fileId, workspace])
        })
        await insertArchive(target)
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const targetDatabase = identityDatabase(target)
        const publicUrl = 'https://forms.example.test'
        const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: createPrivacyDownloadRoutes({ kernel, storage, masterKey, publicUrl,
            content: { read: (id, _, run) => targetDatabase.withTenant(id, run) } }),
        })
        const read = (path: string) => app.fetch(new Request(publicUrl + path, { headers: { cookie } }))
        const urlPath = `/api/v1/gdpr-requests/${requestId}/url`
        const grant = (permissions: string[]) => source.query('UPDATE core.roles SET permissions = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions])
        await grant(['gdpr:manage'])
        expect((await read(urlPath)).status).toBe(403)
        await grant(['gdpr:manage', 'submissions:read_sensitive'])
        const issued = await read(urlPath)
        expect(issued.status, await issued.clone().text()).toBe(200)
        const link: unknown = await issued.json()
        if (typeof link !== 'object' || link === null || !('url' in link) || typeof link.url !== 'string') expect.unreachable('Expected the archive link')
        const archive = await read(link.url)
        expect(archive.status).toBe(200)
        expect(archive.headers.get('cache-control')).toBe('private, no-store')
        expect(Buffer.from(await archive.arrayBuffer())).toEqual(bytes)
        await grant(['gdpr:manage'])
        expect((await read(link.url)).status).toBe(403)
        await grant(['gdpr:manage', 'submissions:read_sensitive'])
        await insertArchive(source)
        await target.query("UPDATE core.files SET expires_at = now() - interval '1 minute' WHERE tenant_id = $1 AND id = $2", [tenantId, fileId])
        expect((await read(link.url)).status).toBe(404)
      } finally {
        try { await kernel.stop() } finally { await rm(directory, { recursive: true, force: true }) }
      }
    })
  })
}, 25_000)
