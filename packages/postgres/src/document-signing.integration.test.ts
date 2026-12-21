import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createServerContext, createWrongformKernel, emptySchema, newId, parsePluginManifest,
  runCoreMigrations, runtimeConfigSchema, SecretKeyRing } from '@wrongform/kernel'
import { createDocumentRenderJob, createDocumentRenderRoutes, createDocumentSigningProvidersRoute, createDocumentTemplateRoutes, createDocumentVerifyRoutes, createHttpApp, createLocalStorage,
  createTenantAuthenticator, createTenantPluginRoutes, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm, seedRealtimeFormRows } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://signing.example.test'
const rendererBytes = Buffer.from('%PDF-1.7\nRenderer fixture\n%%EOF\n')
const finalizedBytes = Buffer.from('%PDF-1.7\n' +
  '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
  '2 0 obj\n<< /Type /Pages /Count 1 /Kids [3 0 R] >>\nendobj\n' +
  '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n' +
  'trailer\n<< /Root 1 0 R /Size 4 >>\n%%EOF\n')
const signerBytes = Buffer.from('%PDF-1.7\nSigning-provider fixture output\n%%EOF\n')
const signerId = 'signing-fixture'
const localSignerId = 'signing-pades'
const command = promisify(execFile)
const policy = { provider: signerId + '/pdf', reason: 'Publication approved',
  visible: { page: 1, rect: { xPt: 10, yPt: 20, wPt: 80, hPt: 26 } } }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps existing queued and failed document jobs during the signing reason migration', { timeout: 20_000 }, async () => {
  const migration = '0210_document_signing_failure_code.sql'
  const source = new URL('../../kernel/migrations/', import.meta.url)
  const previous = await mkdtemp(join(tmpdir(), 'wf-signing-migrations-'))
  try {
    const files = (await readdir(source)).filter(file => file.endsWith('.sql') && file < migration)
    await Promise.all(files.map(file => copyFile(new URL(file, source), join(previous, file))))
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool, previous)
      const { tenantId, formId, userId } = await seedRealtimeFormRows(pool)
      const templateId = newId('dt')
      await pool.transaction(async tx => {
        await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
          VALUES ($1,$2,$3,'Fixture','designed',1)`, [templateId, tenantId, formId])
        await tx.query("INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition) VALUES ($1,$2,1,'{}')",
          [tenantId, templateId])
      })
      const workspace = await pool.query('SELECT workspace_id AS id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
      const workspaceId = v.string().parse(workspace[0]?.id)
      const submissionId = newId('sub')
      for (const status of ['queued', 'failed']) {
        await pool.query(`INSERT INTO core.document_render_jobs (id, tenant_id, submission_id, workspace_id, revision, template_id, template_version,
          file_id, requested_by, requested_by_kind, locale, status, requested_at, completed_at)
          VALUES ($1,$2,$3,$4,'1',$5,1,$6,$7,'user','en',$8,now(),CASE WHEN $8 = 'failed' THEN now() END)`,
        [newId('doc'), tenantId, submissionId, workspaceId, templateId, newId('fil'), userId, status])
      }
      expect((await runCoreMigrations(pool)).applied).toContain(migration)
      expect(await pool.query('SELECT status, failure_code FROM core.document_render_jobs WHERE tenant_id = $1 ORDER BY status', [tenantId]))
        .toEqual([{ status: 'failed', failure_code: null }, { status: 'queued', failure_code: null }])
      await expect(pool.query(`UPDATE core.document_render_jobs SET failure_code = 'signing_identity_unavailable'
        WHERE tenant_id = $1 AND status = 'queued'`, [tenantId])).rejects.toMatchObject({ code: '23514' })
    })
  } finally { await rm(previous, { recursive: true, force: true }) }
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('pins the signing policy and stores only final signer output', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const directory = await mkdtemp(join(tmpdir(), 'wf-signing-fixture-'))
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const core = await createWrongformKernel({ directory, database, installationPool: pool, secretKeys, plugins: [],
      hookLogger: { warn() {}, error() {} } })
    try {
      const kernel = { ...core, isCurrentPlugin: (id: string, candidate: string | null) => candidate === id + '-active',
        configurations: { forTenant: async (id: string, tenant: string) => {
          expect(tenant).toBe(tenantId)
          return id === signerId ? { profile: 'fixture' } : core.configurations.forTenant(id, tenant)
        } } }
      for (const id of ['pdf-chromium', 'pdf-designer', signerId]) {
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
          VALUES ($1,'0.1.0','core','{}','installed',$2)`, [id, id + '-active'])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      kernel.registries.pdfRenderers.registerForReload('pdf-chromium', { name: 'chromium', configSchema: v.strictObject({}), render: async () => rendererBytes })
      kernel.registries.pdfLayouts.registerForReload('pdf-designer', { name: 'designed', definitionSchema: v.strictObject({}),
        plan: () => ({ publishedFileIds: [], tenantLogo: false, verification: false }),
        render: () => ({ html: '<p>Signing fixture</p>', paper: 'A4', orientation: 'portrait',
          marginsMm: { top: 10, bottom: 10, left: 10, right: 10 }, assets: {} }) })
      let invalid = false
      const sign = vi.fn(async (bytes: Uint8Array, input: { readonly reason: string }, config: { readonly profile: string }, signal: AbortSignal) => {
        expect(Buffer.from(bytes)).toEqual(finalizedBytes)
        expect(config.profile).toBe('fixture')
        expect(input.reason).toBe(policy.reason)
        signal.throwIfAborted()
        return invalid ? bytes : signerBytes
      })
      kernel.registries.signingProviders.registerForReload(signerId, { name: 'pdf', configSchema: v.strictObject({ profile: v.string() }), sign })
      kernel.hooks.on({ id: 'pdf-designer', trust: 'core' }, 'document.afterRender', ({ bytes }) => {
        expect(Buffer.from(bytes)).toEqual(rendererBytes)
        return { bytes: finalizedBytes }
      })
      await pool.query(`UPDATE core.roles SET permissions =
        ARRAY['forms:read','submissions:read','documents:read','documents:generate','documents:manage','plugins:read','plugins:manage']
        WHERE tenant_id = $1 AND id = $2`, [tenantId, roleId])
      const versionId = newId('fv')
      const submissionId = newId('sub')
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'first','{}',0,'fixture')`, [versionId, tenantId, formId, emptySchema('en')])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
      const storage = { name: 'local', driver: createLocalStorage(directory) }
      const sessions = createIdentitySessions(database, { masterKey })
      const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl, authenticate: createTenantAuthenticator({ database, sessions,
          resolvePermissions: authorization.resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [...createDocumentRenderRoutes({ kernel, storageAvailable: true }), ...createDocumentTemplateRoutes(kernel, storage),
          createDocumentSigningProvidersRoute(kernel), ...createTenantPluginRoutes({ ...kernel, configurations: core.configurations }),
          ...createDocumentVerifyRoutes(database)],
      })
      const write = (path: string, body: object, etag?: string) => app.fetch(new Request(publicUrl + path, {
        method: etag ? 'PATCH' : 'POST', body: JSON.stringify(body), headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken,
          'content-type': 'application/json', 'idempotency-key': randomUUID(), ...(etag && { 'if-match': etag }) },
      }))
      const readJob = (id: string, credential?: string) => app.fetch(new Request(publicUrl + '/api/v1/document-jobs/' + id,
        credential ? { headers: { cookie: credential } } : undefined))
      const templatePath = '/api/v1/document-templates'
      const templateInput = { formId, name: 'Signed document', definition: {} }
      expect((await write(templatePath, { ...templateInput, sign: { ...policy, provider: 'unavailable/plugin' } })).status).toBe(503)
      const template = await write(templatePath, { ...templateInput, sign: policy })
      expect(template.status).toBe(201)
      const { id: templateId } = v.object({ id: v.string() }).parse(await template.json())
      const templateItem = templatePath + '/' + templateId
      const readTemplate = await app.fetch(new Request(publicUrl + templateItem, { headers: { cookie } }))
      expect(await readTemplate.json()).toMatchObject({ version: 1, sign: policy })
      const preserved = await write(templateItem, { name: 'Signed document v2', definition: {} }, template.headers.get('etag') ?? expect.unreachable())
      expect(preserved.status).toBe(200)
      expect(await preserved.json()).toMatchObject({ version: 2, sign: policy })
      async function queue() {
        const accepted = await write(`/api/v1/submissions/${submissionId}/documents`, { templateId })
        expect(accepted.status).toBe(202)
        return v.object({ id: v.string() }).parse(await accepted.json()).id
      }
      const signed = await queue()
      const fails = await queue()
      const cleared = await write(templateItem, { name: 'Unsigned document', definition: {}, sign: null }, preserved.headers.get('etag') ?? expect.unreachable())
      expect(cleared.status).toBe(200)
      expect(await cleared.json()).not.toHaveProperty('sign')
      const unsigned = await queue()
      const worker = createDocumentRenderJob({ database, kernel, storage, publicUrl })
      const signal = new AbortController().signal
      await worker.handle({ tenantId, documentId: signed }, signal)
      expect(sign).toHaveBeenCalledOnce()
      expect(sign.mock.calls[0]?.[1]).toEqual({ reason: policy.reason, visible: policy.visible })
      await worker.handle({ tenantId, documentId: unsigned }, signal)
      expect(sign).toHaveBeenCalledOnce()
      invalid = true
      await expect(worker.handle({ tenantId, documentId: fails }, signal)).rejects.toMatchObject({ code: 'document.invalid_output' })
      await worker.markExhausted({ tenantId, documentId: fails })
      expect(await (await readJob(fails, cookie)).json()).toEqual({ id: fails, status: 'failed' })
      const records = await pool.query(`SELECT d.id,d.sha256,d.template_version AS version,f.storage_key AS "storageKey"
        FROM core.documents d JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id
        WHERE d.tenant_id = $1 ORDER BY version`, [tenantId])
      expect(records).toEqual([
        { id: signed, version: 2, sha256: createHash('sha256').update(signerBytes).digest('hex'), storageKey: expect.any(String) },
        { id: unsigned, version: 3, sha256: createHash('sha256').update(finalizedBytes).digest('hex'), storageKey: expect.any(String) },
      ])
      const key = v.string().parse(records[0]?.storageKey)
      expect(Buffer.from(await new Response(await storage.driver.get(key)).arrayBuffer())).toEqual(signerBytes)

      const distribution = new URL('../../../plugins/signing-pades/dist/', import.meta.url)
      const manifest = parsePluginManifest(JSON.parse(await readFile(new URL('plugin.json', distribution), 'utf8')))
      const signerBundle: unknown = await import(/* @vite-ignore */ new URL('server.js', distribution).href)
      const { default: setup, configSchema } = v.object({
        default: v.custom<(context: object) => void | Promise<void>>(candidate => typeof candidate === 'function'),
        configSchema: runtimeConfigSchema,
      }).parse(signerBundle)
      const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant vault')
      const signerContext = createServerContext(manifest, kernel.registries, kernel.services, {
        reloading: true, requests: kernel.requests, secrets, approvedPermissions: new Set(manifest.permissions),
      })
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest,approved_permissions)
        VALUES ($1,'0.1.0','core',$2,'installed',$3,$4)`, [localSignerId, manifest, localSignerId + '-active', manifest.permissions])
      core.configurations.register(manifest, configSchema)
      await setup(signerContext.context)
      signerContext.seal()
      const localTemplate = { name: 'Local signature', definition: {}, sign: { ...policy, provider: localSignerId + '/pades-local' } }
      const previousRevision = cleared.headers.get('etag') ?? expect.unreachable()
      expect((await write(templateItem, localTemplate, previousRevision)).status).toBe(503)
      const providers = () => app.fetch(new Request(publicUrl + `/api/v1/forms/${formId}/draft/signing-providers`, { headers: { cookie } }))
      const priorProviders = await providers()
      expect(priorProviders.status).toBe(200)
      expect(await priorProviders.json()).toEqual({ items: [policy.provider] })
      const pluginPath = '/api/v1/plugins/' + localSignerId
      const pluginDetails = await app.fetch(new Request(publicUrl + pluginPath, { headers: { cookie } }))
      expect(await pluginDetails.json()).toMatchObject({ enabled: false })
      const enabled = await write(pluginPath, { enabled: true }, pluginDetails.headers.get('etag') ?? expect.unreachable())
      expect(await enabled.json()).toMatchObject({ enabled: true })
      expect(enabled.status).toBe(200)
      expect(await (await providers()).json()).toEqual({
        items: [policy.provider, localTemplate.sign.provider, localSignerId + '/pades-timestamped'].sort(),
      })
      const local = await write(templateItem, localTemplate, previousRevision)
      expect(local.status).toBe(200)
      const missingIdentity = await queue()
      const expiredIdentity = await queue()
      const password = 'Synthetic signing test'
      const run = (binary: string, args: string[]) => command(binary, args, { cwd: directory, timeout: 5000, env: { ...process.env, LC_ALL: 'C' } })
      await run('openssl', ['req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-noenc', '-days', '1',
        '-subj', '/CN=WrongForm worker fixture', '-keyout', 'key.pem', '-out', 'certificate.pem'])
      await run('openssl', ['pkcs12', '-export', '-inkey', 'key.pem', '-in', 'certificate.pem', '-out', 'identity.p12', '-passout', 'pass:' + password])
      const pkcs12 = (await readFile(join(directory, 'identity.p12'))).toString('base64')
      const value = JSON.stringify({ pkcs12, password })
      const replacementPassword = 'Synthetic replacement test'
      await run('openssl', ['pkcs12', '-export', '-inkey', 'key.pem', '-in', 'certificate.pem', '-out', 'replacement.p12',
        '-passout', 'pass:' + replacementPassword])
      const replacement = JSON.stringify({ pkcs12: (await readFile(join(directory, 'replacement.p12'))).toString('base64'),
        password: replacementPassword })
      await writeFile(join(directory, 'index.txt'), '')
      await writeFile(join(directory, 'serial'), '01\n')
      await writeFile(join(directory, 'ca.cnf'), [
        '[ca]', 'default_ca=fixture', '[fixture]', 'database=index.txt', 'serial=serial', 'new_certs_dir=.',
        'default_md=sha256', 'policy=subject', 'unique_subject=no', '[subject]', 'commonName=supplied',
      ].join('\n'))
      await run('openssl', ['req', '-new', '-key', 'key.pem', '-subj', '/CN=WrongForm date fixture', '-out', 'request.pem'])
      async function datedArchive(name: string, start: string, end: string) {
        await run('openssl', ['ca', '-config', 'ca.cnf', '-batch', '-selfsign', '-cert', 'certificate.pem', '-keyfile', 'key.pem',
          '-startdate', start, '-enddate', end, '-in', 'request.pem', '-out', name + '.pem'])
        await run('openssl', ['pkcs12', '-export', '-inkey', 'key.pem', '-in', name + '.pem', '-out', name + '.p12', '-passout', 'pass:' + password])
        return (await readFile(join(directory, name + '.p12'))).toString('base64')
      }
      const expired = await datedArchive('expired', '20010101000000Z', '20010102000000Z')
      const future = await datedArchive('future', '20990101000000Z', '20990102000000Z')
      await secrets.put({ tenantId: null, owner: localSignerId, name: 'identity' }, value)
      await worker.handle({ tenantId, documentId: missingIdentity }, signal)
      const failedIdentity = { status: 'failed', failureCode: 'signing_identity_unavailable' }
      expect(await (await readJob(missingIdentity, cookie)).json()).toEqual({ id: missingIdentity, ...failedIdentity })
      expect((await readJob(missingIdentity)).status).toBe(401)
      const otherUserId = newId('usr')
      await pool.query("INSERT INTO core.users (id, email, name) VALUES ($1, 'other-editor@example.test', 'Other editor')", [otherUserId])
      await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')",
        [newId('mem'), tenantId, otherUserId, roleId])
      const otherSession = await sessions.issue(otherUserId, { mfaSatisfied: false })
      await sessions.switchTenant(otherSession, tenantId)
      const otherCookie = sessionCookies(otherSession).map(header => header.split(';', 1)[0]).join('; ')
      expect((await readJob(missingIdentity, otherCookie)).status).toBe(404)
      const saveIdentity = (value: string) => app.fetch(new Request(publicUrl + pluginPath + '/secrets/identity', {
        method: 'PUT', body: JSON.stringify({ value }), headers: { cookie, origin: publicUrl, 'x-wf-csrf': csrfToken,
          'content-type': 'application/json', 'idempotency-key': randomUUID() },
      }))
      const identityAddress = { tenantId, owner: localSignerId, name: 'identity' }
      const originalValidator = kernel.services.tenantSecretValidator.bind(kernel.services)
      const validateIdentity = originalValidator(localSignerId, 'identity') ?? expect.unreachable('Expected the signing identity validator')
      async function concurrentUpload(slow: string, fast: string) {
        let started = () => {}
        let resume = () => {}
        const entered = new Promise<void>(resolve => { started = resolve })
        const paused = new Promise<void>(resolve => { resume = resolve })
        const gated: typeof validateIdentity = async (input, abort) => {
          if (input === slow) {
            started()
            await paused
          }
          return validateIdentity(input, abort)
        }
        const validatorSpy = vi.spyOn(kernel.services, 'tenantSecretValidator').mockImplementation((owner, name) =>
          owner === localSignerId && name === 'identity' ? gated : originalValidator(owner, name))
        const delayed = saveIdentity(slow)
        try {
          try {
            await Promise.race([entered, delayed.then(() => expect.unreachable('Expected validation to wait'))])
            expect((await saveIdentity(fast)).status).toBe(204)
          } finally { resume() }
          const rejected = await delayed
          expect(rejected.status).toBe(409)
          expect(await rejected.json()).toMatchObject({ code: 'conflict.stale' })
          expect(await secrets.get(identityAddress)).toBe(fast)
        } finally { validatorSpy.mockRestore() }
      }
      await concurrentUpload(value, replacement)
      await concurrentUpload(replacement, value)
      for (const invalid of [{ pkcs12, password: 'Incorrect synthetic password' }, { pkcs12: 'AA==', password },
        { pkcs12: expired, password }, { pkcs12: future, password }]) {
        const rejected = await saveIdentity(JSON.stringify(invalid))
        expect(rejected.status).toBe(422)
        const problem = await rejected.json()
        expect(problem).toMatchObject({ code: 'validation.plugin_secret' })
        expect(JSON.stringify(problem)).not.toContain(invalid.password)
      }
      expect(await secrets.get(identityAddress)).toBe(value)
      expect(await pool.query(
        "SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'plugin.secret_updated'", [tenantId],
      )).toEqual(Array.from({ length: 2 }, () => ({ data: { pluginId: localSignerId, version: manifest.version } })))
      const configured = await app.fetch(new Request(publicUrl + pluginPath, { headers: { cookie } }))
      expect(await configured.json()).toMatchObject({ enabled: true, secrets: [{ name: 'identity', configured: true }] })
      await secrets.put({ tenantId, owner: localSignerId, name: 'identity' }, JSON.stringify({ pkcs12: expired, password }))
      await worker.handle({ tenantId, documentId: expiredIdentity }, signal)
      await worker.markExhausted({ tenantId, documentId: expiredIdentity })
      expect(await (await readJob(expiredIdentity, cookie)).json()).toEqual({ id: expiredIdentity, ...failedIdentity })
      expect((await saveIdentity(value)).status).toBe(204)
      const signedLocally = await queue()
      await worker.handle({ tenantId, documentId: signedLocally }, signal)
      expect(await (await readJob(signedLocally, cookie)).json()).toEqual({ id: signedLocally, status: 'ready' })
      const localFiles = await pool.query(`SELECT d.id,d.sha256,f.storage_key AS "storageKey"
        FROM core.documents d JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id
        WHERE d.tenant_id = $1 AND d.id IN ($2,$3,$4)`, [tenantId, missingIdentity, signedLocally, expiredIdentity])
      expect(localFiles).toEqual([{ id: signedLocally, sha256: expect.any(String), storageKey: expect.any(String) }])
      const stored = await storage.driver.get(v.string().parse(localFiles[0]?.storageKey))
      const pdf = Buffer.from(await new Response(stored).arrayBuffer())
      expect(localFiles[0]?.sha256).toBe(createHash('sha256').update(pdf).digest('hex'))
      await writeFile(join(directory, 'signed.pdf'), pdf)
      const verification = await run('pdfsig', ['-nocert', '-no-ocsp', 'signed.pdf'])
      expect(verification.stdout).toMatch(/WrongForm worker fixture/u)
      expect(verification.stdout).toMatch(/Signature is Valid/u)
      async function publicVerification(documentId: string) {
        const [location] = await pool.query('SELECT verify_code FROM core.document_verification_locations WHERE tenant_id = $1 AND document_id = $2',
          [tenantId, documentId])
        return app.fetch(new Request(publicUrl + '/api/public/v1/verify/' + v.string().parse(location?.verify_code)))
      }
      const signedVerification = await publicVerification(signedLocally)
      expect(signedVerification.status).toBe(200)
      const signedMetadata: unknown = await signedVerification.json()
      const { signatureRecordedAt } = v.object({ signatureRecordedAt: v.iso.datetime() }).parse(signedMetadata)
      expect(signedMetadata).toEqual({
        tenantName: expect.any(String), formTitle: expect.any(String), submissionNumber: 1, createdAt: expect.any(String),
        status: 'valid', sha256: localFiles[0]?.sha256, signatureRecordedAt,
      })
      expect(await (await publicVerification(unsigned)).json()).not.toHaveProperty('signatureRecordedAt')
      expect((await publicVerification(missingIdentity)).status).toBe(404)
      expect((await publicVerification(expiredIdentity)).status).toBe(404)
      await pool.query('UPDATE core.documents SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, signedLocally])
      expect(await (await publicVerification(signedLocally)).json()).toMatchObject({ status: 'revoked', signatureRecordedAt })
      await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'documents:manage') WHERE tenant_id = $1 AND id = $2",
        [tenantId, roleId])
      expect((await providers()).status).toBe(403)
    } finally { await core.stop(); await rm(directory, { recursive: true, force: true }) }
  })
})
