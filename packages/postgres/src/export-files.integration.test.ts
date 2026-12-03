import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import { createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createLocalStorage, renderResponseExport } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const installation = { id: 'exports-core', package: '@wrongform/plugin-exports-core', version: '0.1.0', trust: 'core' } as const
const sample = 'Approved uploaded content'
const digest = createHash('sha256').update(sample).digest('hex')

function formSchema(current: boolean) {
  const schema = emptySchema('en')
  const field = { kind: 'field', type: 'core-fields/file', typeVersion: 1, props: {}, layout: { span: 12 } }
  const nodes = {
    nd_1: { ...field, id: 'nd_1', key: current ? 'attachment' : 'oldAttachment' },
    nd_2: { ...field, id: 'nd_2', key: 'confidential', sensitive: true },
    nd_3: { ...field, id: 'nd_3', key: 'nowConfidential', sensitive: current },
    nd_4: { ...field, id: 'nd_4', key: 'review' },
    nd_5: { ...field, id: 'nd_5', key: 'otherResponse' },
  }
  return { ...schema, nodes, pages: schema.pages.map(page => ({ ...page, children: Object.keys(nodes) })) }
}

function readSmallZip(bytes: Buffer) {
  const end = bytes.length - 22
  expect(bytes.readUInt32LE(end)).toBe(0x06054b50)
  const entries = new Map<string, string>()
  let offset = bytes.readUInt32LE(end + 16)
  const count = bytes.readUInt16LE(end + 10)
  for (let index = 0; index < count; index++) {
    expect(bytes.readUInt32LE(offset)).toBe(0x02014b50)
    const nameSize = bytes.readUInt16LE(offset + 28)
    const local = bytes.readUInt32LE(offset + 42)
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameSize)
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28)
    const compressed = bytes.subarray(start, start + bytes.readUInt32LE(offset + 20))
    entries.set(name, (bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(compressed) : compressed).toString('utf8'))
    offset += 46 + nameSize + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32)
  }
  return entries
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('packages only selected clean attachment bytes and sends projected cells to row hooks', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 73))
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-export-files-'))
    try {
      const packages = join(directory, 'node_modules', '@wrongform')
      await mkdir(packages, { recursive: true })
      await symlink(fileURLToPath(new URL('../../../plugins/exports-core/', import.meta.url)), join(packages, 'plugin-exports-core'), 'junction')
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
        [installation.id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions: [] },
      } }))
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: [installation],
        corePackages: new Map([[installation.id, installation.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        expect(kernel.plugins.status(installation.id)?.state).toBe('ready')
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
        const original = newId('fv')
        const current = newId('fv')
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($3,$1,$2,1,$5::jsonb,'old','{}',0,'fixture'),($4,$1,$2,2,$6::jsonb,'current','{}',0,'fixture')`,
        [tenantId, formId, original, current, formSchema(false), formSchema(true)])
        const [form] = await pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published'
          WHERE tenant_id = $1 AND id = $2 RETURNING workspace_id`, [tenantId, formId, current])
        if (typeof form?.workspace_id !== 'string') throw new Error('Missing fixture workspace')
        const workspaceId = form.workspace_id
        const submission = newId('sub')
        const unselected = newId('sub')
        const storage = createLocalStorage(join(directory, 'private'))
        async function file(name: string, owner: string, status = 'clean') {
          const fileId = newId('fil')
          const storageKey = `t/${tenantId}/2026/12/${fileId}`
          const body = new TextEncoder().encode(sample)
          const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(body); controller.close() } })
          await storage.put(storageKey, stream, { size: body.length, mime: 'text/plain' })
          await pool.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
            VALUES ($1,$2,'local',$3,$4,'text/plain',$5,$6,$7,'submission',$8)`, [fileId, tenantId, storageKey, name, body.length, digest, status, owner])
          return { fileId, name, mime: 'text/plain', size: body.length }
        }
        const admitted = await file('Admitted.txt', submission)
        const olderValues = {
          oldAttachment: [admitted], confidential: [await file('Sensitive.txt', submission)],
          nowConfidential: [await file('Reclassified.txt', submission)], review: [await file('Quarantine.txt', submission, 'quarantined')],
          otherResponse: [await file('Other response.txt', unselected)],
        }
        await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
          VALUES ($4,$1,$2,$3,1,'new',$6::jsonb,'{}'),($5,$1,$2,$3,2,'other','{}','{}')`,
        [tenantId, formId, original, submission, unselected, olderValues])
        let hookCalls = 0
        kernel.hooks.on({ id: 'disabled-fixture', trust: 'core' }, 'export.row', () => {
          hookCalls += 100
        })
        kernel.hooks.on({ id: installation.id, trust: 'core' }, 'export.row', ({ form, columns, row }) => {
          hookCalls++
          expect(form).toEqual({ id: formId, workspaceId, versionId: current })
          expect(columns).toEqual([{ key: 'number', label: { en: 'Response number', tr: 'Yanıt numarası' } }])
          expect(row).toEqual([1])
          return { row: [7] }
        })
        const storageKey = `t/${tenantId}/2026/12/${newId('fil')}`
        const target = { tenantId, formId, workspaceId, versionId: current, latestNumber: 2, locale: 'en', format: 'zip', storageKey,
          signal: new AbortController().signal, query: { columns: ['number'], filter: { field: 'status', op: 'eq', value: 'new' } },
          includeFiles: true } as const
        const output = await renderResponseExport(database, kernel, { name: 'local', driver: storage }, target)
        expect(output).toMatchObject({ mime: 'application/zip', rowCount: 1, processedCount: 1 })
        const zipped = Buffer.from(await new Response(await storage.get(storageKey)).arrayBuffer())
        expect([...readSmallZip(zipped)]).toEqual([['responses.csv', 'Response number\r\n7\r\n'], ['attachments/1-Admitted.txt', sample]])
        expect(hookCalls).toBe(1)

        kernel.hooks.on({ id: installation.id, trust: 'core' }, 'export.row', () => ({ row: [0, 'extra cell'] }))
        const withoutFiles = `t/${tenantId}/2026/12/${newId('fil')}`
        await renderResponseExport(database, kernel, { name: 'local', driver: storage }, {
          ...target, storageKey: withoutFiles, includeFiles: false,
        })
        const plain = Buffer.from(await new Response(await storage.get(withoutFiles)).arrayBuffer())
        expect([...readSmallZip(plain)]).toEqual([['responses.csv', 'Response number\r\n1\r\n']])

        const corrupted = new TextEncoder().encode('O' + sample.slice(1))
        const changed = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(corrupted); controller.close() } })
        await storage.put(`t/${tenantId}/2026/12/${admitted.fileId}`, changed, { size: corrupted.length, mime: 'text/plain' })
        const unsafeTarget = `t/${tenantId}/2026/12/${newId('fil')}`
        await expect(renderResponseExport(database, kernel, { name: 'local', driver: storage }, { ...target, storageKey: unsafeTarget }))
          .rejects.toThrow('Stored export attachment does not match the confirmed file')
        expect(await storage.head(unsafeTarget)).toBeNull()
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
