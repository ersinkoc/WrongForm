import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createWrongformClient, createWrongformRequest } from '@wrongform/sdk'
import type { WrongformClientOptions } from '@wrongform/sdk'

const dockerSpec = fileURLToPath(new URL('../../../../deploy/docker-compose.yml', import.meta.url))
const receiverScript = fileURLToPath(new URL('./company-webhook-receiver.mjs', import.meta.url))
const receiverName = 'company-webhook.internal'
const receiverOrigin = 'https://' + receiverName + ':9443'
const databaseFile = '/var/lib/wrongform/installation-url'
const ownerEmail = 'company-application-owner@example.test'
const seedSchema = v.object({ tenantId: v.string(), sampleFormId: v.string() })
const credentialSchema = v.object({ token: v.string(), csrfToken: v.string() })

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
  const identity = createIdentitySessions(database, { masterKey: Buffer.from(config.masterKey, 'base64') })
  const session = await identity.issue(userId, { mfaSatisfied: true })
  await identity.switchTenant(session, tenantId)
  process.stdout.write(JSON.stringify({ token: session.token, csrfToken: session.csrfToken }))
} finally { await database.close() }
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
  readonly sampleFormId: string
  readonly client: ReturnType<typeof createWrongformClient>
  readonly request: ReturnType<typeof createWrongformRequest>
  readonly browserCookies: readonly { readonly name: string; readonly value: string; readonly url: string }[]
  readonly webhookLog: () => string
}) => Promise<Result>) {
  const port = await freePort()
  const origin = new URL(`http://127.0.0.1:${port}`)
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
  const compose = (args: string[], input?: string) => execFileSync('docker',
    ['compose', '-p', project, '-f', dockerSpec, '-f', overlay, '--profile', 'mail', ...args],
    { input, encoding: 'utf8', env: environment, stdio: ['pipe', 'pipe', 'inherit'] })
  const cert = join(directory, 'cert.pem')
  const key = join(directory, 'key.pem')
  writeFileSync(overlay, JSON.stringify({
    services: {
      app: { environment: { NODE_EXTRA_CA_CERTS: '/company-e2e-cert.pem' }, volumes: [`${cert}:/company-e2e-cert.pem:ro`] },
      receiver: { image: 'node:26.13.1-bookworm-slim', command: ['node', '/receiver/index.mjs'],
        volumes: [`${cert}:/receiver/cert.pem:ro`, `${key}:/receiver/key.pem:ro`, `${receiverScript}:/receiver/index.mjs:ro`],
        networks: { default: { aliases: [receiverName] } } },
    },
  }))
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=' + receiverName, '-addext', 'subjectAltName=DNS:' + receiverName,
      '-keyout', key, '-out', cert], { stdio: 'ignore' })
    compose(['up', '-d', '--no-deps', 'receiver'])
    const receiverId = compose(['ps', '-q', 'receiver']).trim()
    const ip = execFileSync('docker', ['inspect', '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', receiverId],
      { encoding: 'utf8' }).trim()
    if (!ip) throw new Error('The local webhook receiver has no address')
    environment.WRONGFORM_SECURITY_WEBHOOK_PRIVATE_TARGETS = JSON.stringify([{ origin: receiverOrigin, ips: [ip] }])
    compose(['up', '-d', ...(process.env.WRONGFORM_IMAGE ? ['--no-build'] : ['--build']), '--wait', '--wait-timeout', '90'])
    const mailpit = new URL('http://' + compose(['port', 'mailpit', '8025']).trim())
    const userId = compose(['exec', '-T', 'app', 'wrongform', 'create-platform-admin', '--database-url-file', databaseFile,
      '--email', ownerEmail, '--name', 'Company application fixture'], randomUUID() + '\n').trim()
    const { tenantId, sampleFormId } = seedSchema.parse(JSON.parse(compose(['exec', '-T', 'app', 'wrongform', 'seed-demo',
      '--database-url-file', databaseFile, '--owner-email', ownerEmail])))
    const { token, csrfToken } = credentialSchema.parse(JSON.parse(compose(['exec', '-T', 'app', 'node', '--input-type=module',
      '-', userId, tenantId], sessionScript)))
    const browserCookies = [{ name: 'wf_session', value: token, url: origin.origin }, { name: 'wf_csrf', value: csrfToken, url: origin.origin }]
    const clientOptions: WrongformClientOptions = { baseUrl: origin.origin, tenantId, csrfToken: () => csrfToken, fetch(input, options) {
      const headers = new Headers(options?.headers)
      headers.set('origin', origin.origin)
      headers.set('cookie', browserCookies.map(({ name, value }) => `${name}=${value}`).join('; '))
      return fetch(input, { ...options, headers })
    } }
    return await run({ origin, mailpit, webhookUrl: receiverOrigin + '/events', tenant: 'wrongform-demo', sampleFormId, browserCookies,
      client: createWrongformClient(clientOptions), request: createWrongformRequest(clientOptions),
      webhookLog: () => compose(['logs', '--no-color', '--no-log-prefix', 'receiver']) })
  } finally {
    try { compose(['down', '-v', '--remove-orphans']) } finally { rmSync(directory, { recursive: true, force: true }) }
  }
}
