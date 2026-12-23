import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createWrongformClient, createWrongformRequest } from '@wrongform/sdk'
import type { WrongformClientOptions } from '@wrongform/sdk'

const dockerSpec = fileURLToPath(new URL('../../../../deploy/docker-compose.yml', import.meta.url))
const rendererSpec = fileURLToPath(new URL('../../../../deploy/docker-compose.pdf.yml', import.meta.url))
const receiverScript = fileURLToPath(new URL('./company-webhook-receiver.mjs', import.meta.url))
const receiverName = 'company-webhook.internal'
const receiverOrigin = 'https://' + receiverName + ':9443'
const databaseFile = '/var/lib/wrongform/installation-url'
const configFile = '/var/lib/wrongform/config.json'
const demoTarget = 'company-assigned'
const targetDatabase = 'wrongform_assigned'
const primaryDatabase = 'wrongform'
const assignedSlug = 'assigned-company'
const ownerEmail = 'company-application-owner@example.test'
const seedSchema = v.object({ tenantId: v.string(), sampleFormId: v.string() })
const credentialSchema = v.object({ token: v.string(), csrfToken: v.string() })

const editorIdentityScript = `
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const cli = pathToFileURL(realpathSync('/opt/wrongform/node_modules/@wrongform/cli/dist/cli.js'))
const { hashPassword, newId } = await import(new URL('../../kernel/dist/index.js', cli))
const hash = await hashPassword(readFileSync(0, 'utf8'))
process.stdout.write(JSON.stringify({
  userId: newId('usr'), sharedMembership: newId('mem'), assignedMembership: newId('mem'), hash,
}))
`

const sessionScript = `
import { readFile, realpath } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const [userId, tenantId] = process.argv.slice(2)
const cli = pathToFileURL(await realpath('/opt/wrongform/node_modules/@wrongform/cli/dist/cli.js'))
const { createDatabasePools, createIdentitySessions } = await import(new URL('../../kernel/dist/index.js', cli))
const { postgresDriver } = await import(new URL('../../postgres/dist/index.js', cli))
const config = JSON.parse(await readFile('/var/lib/wrongform/config.json', 'utf8'))
const database = await createDatabasePools(config.database, postgresDriver)
try {
  const masterKey = Buffer.from(config.masterKey, 'base64')
  const identity = createIdentitySessions(database, { masterKey })
  const session = await identity.issue(userId, { mfaSatisfied: true })
  await database.withPlatform('identity', sql => sql.query("UPDATE core.sessions SET mfa_method = 'totp' WHERE id = $1", [session.id]))
  if (tenantId) await identity.switchTenant(session, tenantId)
  process.stdout.write(JSON.stringify({ token: session.token, csrfToken: session.csrfToken }))
} finally { await database.close() }
`

const targetConfigScript = `
import { readFile, writeFile } from 'node:fs/promises'
const [path, installationFile, target, databaseName] = process.argv.slice(2)
const config = JSON.parse(await readFile(path, 'utf8'))
if (config.databaseTargets) throw new Error('Expected a new disposable installation')
function forDatabase(url) {
  const resolved = new URL(url)
  if (resolved.hostname !== 'postgres') throw new Error('Expected the disposable Compose database')
  resolved.pathname = '/' + databaseName
  return resolved.href
}
const installationUrl = await readFile(installationFile, 'utf8')
config.databaseTargets = { [target]: {
  installationUrl: forDatabase(installationUrl), url: forDatabase(config.database.url),
  platformUrl: forDatabase(config.database.platformUrl),
} }
await writeFile(path, JSON.stringify(config))
`

async function freePort() {
  const server = createServer()
  await new Promise<void>((ready, fail) => server.once('error', fail).listen(0, '127.0.0.1', ready))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a local TCP port')
    return address.port
  } finally { await server[Symbol.asyncDispose]() }
}

export async function withCompanyInstallation<Result>(run: (fixture: {
  readonly origin: URL
  readonly mailpit: URL
  readonly webhookUrl: string
  readonly tenant: string
  readonly tenantId: string
  readonly editorSignIn?: { readonly email: string; readonly password: string }
  readonly sampleFormId: string
  readonly workspaceId: string
  readonly placement: 'shared' | 'assigned'
  readonly verifyStoredResponses: (formId: string, ids: readonly string[]) => void
  readonly client: ReturnType<typeof createWrongformClient>
  readonly request: ReturnType<typeof createWrongformRequest>
  readonly browserCookies: readonly { readonly name: string; readonly value: string; readonly url: string }[]
  readonly webhookLog: () => string
  readonly inspectPdf: (pdf: Buffer) => string
  readonly inspectPdfWords: (pdf: Buffer) => string
  readonly inspectPdfSignature: (pdf: Buffer) => string
}) => Promise<Result>, { bothPlacements = false, rendererImage, https = false }: {
  bothPlacements?: boolean; rendererImage?: string; https?: boolean
} = {}) {
  const port = await freePort()
  const origin = new URL(`${https ? 'https' : 'http'}://127.0.0.1:${port}`)
  const directory = mkdtempSync(join(tmpdir(), 'wrongform-company-e2e-'))
  const project = 'wrongform-company-e2e-' + randomUUID().slice(0, 8)
  const overlay = join(directory, 'compose.json')
  const image = process.env.WRONGFORM_IMAGE ?? 'wrongform:company-e2e'
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !key.startsWith('WRONGFORM_') && key !== 'COMPOSE_PROFILES'))
  Object.assign(environment, {
    WRONGFORM_IMAGE: image, WRONGFORM_PORT: String(port), WRONGFORM_PUBLIC_URL: origin.origin, WRONGFORM_MAILPIT_PORT: '0',
    WRONGFORM_SMTP_URL: 'smtp://mailpit:1025', WRONGFORM_SMTP_FROM: 'company-application@example.test', WRONGFORM_STORAGE_DEFAULT: 'local',
  })
  const rendererArgs = rendererImage ? ['-f', rendererSpec, '--profile', 'pdf'] : []
  const compose = (args: string[], input?: string | Buffer) => execFileSync('docker',
    ['compose', '-p', project, '-f', dockerSpec, ...rendererArgs, '-f', overlay, '--profile', 'mail', ...args],
    { input, encoding: 'utf8', env: environment, stdio: ['pipe', 'pipe', 'inherit'] })
  const cert = join(directory, 'cert.pem')
  const key = join(directory, 'key.pem')
  const httpsCert = join(directory, 'https-cert.pem')
  const httpsKey = join(directory, 'https-key.pem')
  const roots = https ? getCACertificates('default') : undefined
  try {
    const profile = rendererImage && process.env.WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE
    writeFileSync(overlay, JSON.stringify({
      services: {
        app: {
          environment: { NODE_EXTRA_CA_CERTS: '/company-e2e-cert.pem', ...(https && {
            WRONGFORM_HTTP_TLS_CERTIFICATE_FILE: '/run/company-https-cert.pem',
            WRONGFORM_HTTP_TLS_KEY_FILE: '/run/company-https-key.pem',
          }) },
          volumes: [`${cert}:/company-e2e-cert.pem:ro`, ...(https ? [
            `${httpsCert}:/run/company-https-cert.pem:ro`, `${httpsKey}:/run/company-https-key.pem:ro`,
          ] : [])],
          ...(https && { healthcheck: { test: ['CMD', 'node', '-e',
            'require("node:https").get({host:"127.0.0.1",port:3000,path:"/readyz",ca:require("node:fs").readFileSync("/run/company-https-cert.pem")}, response => { response.resume(); if (response.statusCode !== 200) process.exitCode = 1 })',
          ] } }),
        },
        receiver: { image: 'node:26.13.1-bookworm-slim', command: ['node', '/receiver/index.mjs'],
          volumes: [`${cert}:/receiver/cert.pem:ro`, `${key}:/receiver/key.pem:ro`, `${receiverScript}:/receiver/index.mjs:ro`],
          networks: { default: { aliases: [receiverName] } } },
        ...(profile && { renderer: { security_opt: ['seccomp=' + realpathSync(profile)] } }),
      },
    }))
    if (roots) {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
        '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', httpsKey, '-out', httpsCert], { stdio: 'ignore' })
      chmodSync(httpsKey, 0o444)
      setDefaultCACertificates([...roots, readFileSync(httpsCert, 'utf8')])
    }
    if (rendererImage) {
      const token = join(directory, 'renderer-token')
      writeFileSync(token, randomBytes(32).toString('base64url'), { mode: 0o600 })
      // The private parent directory protects the host file. Compose mounts the
      // file read-only for service users whose UID can differ from the runner.
      chmodSync(token, 0o444)
      Object.assign(environment, { WRONGFORM_RENDERER_IMAGE: rendererImage, WRONGFORM_RENDERER_TOKEN_PATH: token })
    }
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=' + receiverName, '-addext', 'subjectAltName=DNS:' + receiverName,
      '-keyout', key, '-out', cert], { stdio: 'ignore' })
    compose(['up', '-d', '--no-deps', 'receiver'])
    const receiverId = compose(['ps', '-q', 'receiver']).trim()
    const ip = execFileSync('docker', ['inspect', '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', receiverId],
      { encoding: 'utf8' }).trim()
    if (!ip) throw new Error('The local webhook receiver has no address')
    environment.WRONGFORM_SECURITY_WEBHOOK_PRIVATE_TARGETS = JSON.stringify([{ origin: receiverOrigin, ips: [ip] }])
    try {
      compose(['up', '-d', ...(process.env.WRONGFORM_IMAGE ? ['--no-build'] : ['--build']), '--wait', '--wait-timeout', '90'])
    } catch (error) {
      if (rendererImage) process.stderr.write(compose(['logs', '--no-color', 'renderer']))
      throw error
    }
    const mailpit = new URL('http://' + compose(['port', 'mailpit', '8025']).trim())
    const userId = compose(['exec', '-T', 'app', 'wrongform', 'create-platform-admin', '--database-url-file', databaseFile,
      '--email', ownerEmail, '--name', 'Company application fixture'], randomUUID() + '\n').trim()
    const { tenantId, sampleFormId } = seedSchema.parse(JSON.parse(compose(['exec', '-T', 'app', 'wrongform', 'seed-demo',
      '--database-url-file', databaseFile, '--owner-email', ownerEmail])))
    const issueSession = (organization?: string) => credentialSchema.parse(JSON.parse(compose(['exec', '-T', 'app', 'node', '--input-type=module',
      '-', userId, ...(organization ? [organization] : [])], sessionScript)))
    const psql = (database: string, sql: string, args: readonly string[] = []) => compose([
      'exec', '-T', 'postgres', 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'wrongform', '-d', database,
      ...args.flatMap(argument => ['-v', argument]),
    ], sql).trim()
    const editorSignIn = bothPlacements ? { email: 'company-form-editor@example.test', password: randomUUID() } : undefined

    async function fixture(organization: string, tenant: string, placement: 'shared' | 'assigned', seedForm?: string) {
      const { token, csrfToken } = issueSession(organization)
      const browserCookies = [
        { name: '__Host-wf_session', value: token, domain: origin.hostname, path: '/', secure: true },
        { name: '__Host-wf_csrf', value: csrfToken, domain: origin.hostname, path: '/', secure: true },
      ]
      const clientOptions: WrongformClientOptions = { baseUrl: origin.origin, tenantId: organization, csrfToken: () => csrfToken, fetch(input, options) {
        const headers = new Headers(options?.headers)
        headers.set('origin', origin.origin)
        if (bothPlacements) headers.set('connection', 'close')
        headers.set('cookie', browserCookies.map(({ name, value }) => `${name}=${value}`).join('; '))
        return fetch(input, { ...options, headers })
      } }
      const client = createWrongformClient(clientOptions)
      const workspaceId = seedForm
        ? (await client.form(seedForm)).value.workspaceId
        : (await client.formWorkspaceOptions()).items[0]?.id
      if (!workspaceId) throw new Error('The organization has no fixture workspace')
      const sampleFormId = seedForm ?? (await client.createBlankForm({ title: 'Prepared assigned fixture', workspaceId }, randomUUID())).id
      return { origin, mailpit, webhookUrl: receiverOrigin + '/events', tenant, tenantId: organization,
        ...(editorSignIn && { editorSignIn }), workspaceId, sampleFormId, browserCookies, placement,
        client, request: createWrongformRequest(clientOptions), webhookLog: () => compose(['logs', '--no-color', '--no-log-prefix', 'receiver']),
        inspectPdf: (pdf: Buffer) => compose(['exec', '-T', 'renderer', 'pdfinfo', '-f', '1', '-l', '5', '-'], pdf),
        inspectPdfWords: (pdf: Buffer) => compose(['exec', '-T', 'renderer', 'pdftotext', '-bbox', '-', '-'], pdf),
        inspectPdfSignature: (pdf: Buffer) => compose(['exec', '-T', 'renderer', 'sh', '-ec',
          'file=$(mktemp); trap \'rm -f -- "$file"\' EXIT; cat > "$file"; LC_ALL=C pdfsig -nocert -no-ocsp "$file"'], pdf),
        verifyStoredResponses(formId: string, ids: readonly string[]) {
          if (!bothPlacements) return
          const count = (database: string) => Number(psql(database, `SELECT count(*) FROM core.submissions
            WHERE tenant_id = :'tenant' AND form_id = :'form' AND id = ANY(string_to_array(:'ids', ','));\n`,
          ['tenant=' + organization, 'form=' + formId, 'ids=' + ids.join(',')]))
          const [current, alternate] = placement === 'shared' ? [primaryDatabase, targetDatabase] : [targetDatabase, primaryDatabase]
          if (count(current) !== ids.length || count(alternate) !== 0) throw new Error('The fixture responses used the wrong database')
        },
      }
    }

    if (!editorSignIn) return await run(await fixture(tenantId, 'wrongform-demo', 'shared', sampleFormId))

    const general = issueSession()
    const create = await fetch(new URL('/api/platform/v1/tenants', origin), {
      method: 'POST', headers: { Origin: origin.origin, Connection: 'close', Cookie: `__Host-wf_session=${general.token}; __Host-wf_csrf=${general.csrfToken}`,
        'X-WF-CSRF': general.csrfToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: assignedSlug, name: 'Assigned company fixture', planId: 'demo-team', ownerUserId: userId }),
    })
    if (!create.ok) throw new Error('Could not provision the assigned fixture organization: ' + create.status)
    const { id: assignedId } = v.object({ id: v.string() }).parse(await create.json())
    const editor = v.object({
      userId: v.string(), sharedMembership: v.string(), assignedMembership: v.string(), hash: v.string(),
    }).parse(JSON.parse(compose(['exec', '-T', 'app', 'node', '--input-type=module', '-e', editorIdentityScript], editorSignIn.password)))
    psql(primaryDatabase, `
      BEGIN;
      INSERT INTO core.users (id, email, name, password_hash) VALUES (:'user', :'email', 'Company form editor', :'hash');
      INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
      SELECT CASE WHEN tenant_id = :'shared' THEN :'shared_membership' ELSE :'assigned_membership' END,
        tenant_id, :'user', id, 'active'
      FROM core.roles WHERE tenant_id IN (:'shared', :'assigned') AND key = 'editor' AND is_system;
      COMMIT;
    `, ['user=' + editor.userId, 'email=' + editorSignIn.email, 'hash=' + editor.hash, 'shared=' + tenantId, 'assigned=' + assignedId,
      'shared_membership=' + editor.sharedMembership, 'assigned_membership=' + editor.assignedMembership])
    const staged = await fixture(assignedId, assignedSlug, 'assigned')
    compose(['stop', 'app'])
    psql(primaryDatabase, 'CREATE DATABASE wrongform_assigned;\n')
    compose(['run', '--rm', '--no-deps', '-T', '--entrypoint', 'node', 'bootstrap', '--input-type=module',
      '-', configFile, databaseFile, demoTarget, targetDatabase], targetConfigScript)
    const cli = (command: string, args: readonly string[]) => compose(['run', '--rm', '--no-deps', '-T',
      '--entrypoint', 'wrongform', 'bootstrap', 'tenant-database', command, '--config-file', configFile, '--target', demoTarget, ...args])
    cli('migrate', ['--directory', '/opt/wrongform'])
    cli('reserve', ['--tenant', assignedId])
    cli('copy-all', ['--tenant', assignedId, '--offline'])

    cli('activate', ['--tenant', assignedId, '--offline'])
    compose(['up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '90', 'app'])
    const shared = await fixture(tenantId, 'wrongform-demo', 'shared', sampleFormId)
    const dedicated = await fixture(assignedId, assignedSlug, 'assigned', staged.sampleFormId)
    const initialized = v.object({ status: v.literal('ready'), version: v.literal(1) })
    initialized.parse(await (await dedicated.request('/tenant/response-encryption/initialize', 'POST')).json())
    const keys = (database: string) => Number(psql(database,
      "SELECT count(*) FROM core.encryption_keys WHERE tenant_id = :'tenant';\n", ['tenant=' + assignedId]))
    if (keys(primaryDatabase) !== 1 || keys(targetDatabase) !== 0) throw new Error('The local response key used the wrong database')
    await run(shared)
    return await run(dedicated)
  } finally {
    try { compose(['down', '-v', '--remove-orphans']) } finally {
      if (roots) setDefaultCACertificates(roots)
      rmSync(directory, { recursive: true, force: true })
    }
  }
}
