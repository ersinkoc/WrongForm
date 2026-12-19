import { readFile, writeFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { v } from '@oxog/vld'
import { authorizationCases } from './authorization-cases.ts'

const vitestReport = v.object({ testResults: v.array(v.object({
  name: v.string(),
  assertionResults: v.array(v.object({ title: v.string(), status: v.string() })),
})) })
const document = v.object({
  openapi: v.string().regex(/^3\.1\.\d+$/u),
  paths: v.record(v.string(), v.record(v.string(), v.unknown())),
})
const authenticationGate = v.enum(['none', 'optional', 'required', 'platform'])
const operation = v.object({
  operationId: v.string().min(1),
  'x-wrongform-authentication': authenticationGate,
})
const caseIds = v.array(v.string())
const evidenceOperation = v.object({
  operationId: v.string().min(1), method: v.string().min(1), path: v.string().min(1), evidence: caseIds,
})
const evidenceReport = v.object({ operations: v.array(evidenceOperation).min(1) })
const matrixOperation = evidenceOperation.extend({ authentication: authenticationGate })
const matrixReport = v.object({ operations: v.array(matrixOperation).min(1) })
const resultSource = v.enum(['postgres', 'dedicated', 'keycloak'])
const httpMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'])

function readPackagedOperations(input: unknown) {
  const { openapi, paths } = document.parse(input)
  const seen = new Set<string>()
  const operations = Object.entries(paths).flatMap(([path, item]) =>
    Object.entries(item).filter(([method]) => httpMethods.has(method)).map(([method, raw]) => {
      const { operationId, 'x-wrongform-authentication': authentication } = operation.parse(raw)
      if (seen.has(operationId)) throw new Error(`Repeated OpenAPI operation: ${operationId}`)
      seen.add(operationId)
      return { operationId, method, path, authentication }
    }),
  ).sort((left, right) => left.operationId.localeCompare(right.operationId, 'en'))
  return { openapi, operations, seen }
}

function casesForSource(source: v.infer<typeof resultSource>) {
  return authorizationCases.filter(entry => ('source' in entry ? entry.source : 'postgres') === source)
}

function readAuthorizationResults(input: unknown, root: string, source: v.infer<typeof resultSource>) {
  const { testResults } = vitestReport.parse(input)
  const cases = casesForSource(source)
  const observed = new Map<string, string>()
  for (const { name, assertionResults } of testResults) {
    const file = relative(root, name).replaceAll('\\', '/')
    for (const { title, status } of assertionResults) {
      const testCase = cases.find(entry => entry.file === file && entry.title === title)
      if (!testCase) continue
      if (observed.has(testCase.id)) throw new Error(`Repeated authorization result: ${testCase.id}`)
      observed.set(testCase.id, status)
    }
  }
  return { cases, observed }
}

export function collectAuthorizationCases(input: unknown, root: string, source: v.infer<typeof resultSource> = 'postgres'): string[] {
  const { observed } = readAuthorizationResults(input, root, source)
  for (const [id, status] of observed) {
    if (status !== 'passed') throw new Error(`Authorization case did not pass: ${id}`)
  }
  return [...observed.keys()].sort()
}

export function requirePostgresAuthorizationTestInventory(input: unknown, root: string): number {
  const { cases, observed } = readAuthorizationResults(input, root, 'postgres')
  const missing = cases.filter(entry => !observed.has(entry.id))
  if (missing.length) {
    throw new Error(missing.map(({ id, file, title }) => `Missing PostgreSQL authorization test: ${id} (${file} / ${title})`).join('\n'))
  }
  return observed.size
}

export function buildAuthorizationEvidence(input: unknown, shards: readonly unknown[]) {
  const recognized = new Set<string>(authorizationCases.map(testCase => testCase.id))
  const passed = new Set<string>()
  for (const shard of shards) {
    for (const id of caseIds.parse(shard)) {
      if (!recognized.has(id)) throw new Error(`Unknown authorization case: ${id}`)
      if (passed.has(id)) throw new Error(`Repeated authorization result: ${id}`)
      passed.add(id)
    }
  }
  for (const id of recognized) {
    if (!passed.has(id)) throw new Error(`Missing passing authorization case: ${id}`)
  }

  const byOperation = new Map<string, string[]>()
  for (const testCase of authorizationCases) {
    for (const id of testCase.operations) {
      const evidence = byOperation.get(id) ?? []
      evidence.push(testCase.id)
      byOperation.set(id, evidence)
    }
  }
  const { openapi, operations: packaged, seen } = readPackagedOperations(input)
  const operations = packaged.map(entry => ({ ...entry, evidence: byOperation.get(entry.operationId) ?? [] }))
  for (const id of byOperation.keys()) {
    if (!seen.has(id)) throw new Error(`Authorization case refers to a missing OpenAPI operation: ${id}`)
  }
  const withEvidence = byOperation.size
  return {
    openapi,
    summary: { operations: operations.length, withEvidence, withoutEvidence: operations.length - withEvidence },
    operations,
    cases: authorizationCases,
  }
}

export function matchesPackagedAuthorizationInventory(input: unknown, packagedOpenApi: unknown): boolean {
  const { operations: reported } = matrixReport.parse(input)
  const { operations: packaged } = readPackagedOperations(packagedOpenApi)
  const byId = new Map(reported.map(entry => [entry.operationId, entry]))
  return byId.size === reported.length && reported.length === packaged.length && packaged.every(entry => {
    const report = byId.get(entry.operationId)
    return report?.path === entry.path && report.method === entry.method && report.authentication === entry.authentication
  })
}

export function requireOperationEvidence(input: unknown): void {
  const { operations } = evidenceReport.parse(input)
  const missing = operations.filter(entry => entry.evidence.length === 0)
  if (missing.length === 0) return
  const details = missing.map(entry => `${entry.method.toUpperCase()} ${entry.path} (${entry.operationId})`)
  throw new Error(['Packaged operations without a passing authorization case', ...details].join('\n'))
}

const directoryPath = '/api/v1/plugins/auth-scim/v2'
const mcpPath = '/api/v1/plugins/mcp/mcp'
const publicCapabilityCases = new Set([
  'respondent-session-authority-matrix-contract',
  'respondent-payment-authority-matrix-contract',
  'payment-provider-webhook-authority-matrix-contract',
  'respondent-analytics-authority-matrix-contract',
  'respondent-proof-authority-matrix-contract',
  'respondent-contact-recovery-matrix-contract',
  'respondent-file-authority-matrix-contract',
  'response-correction-authority-matrix-contract',
  'workflow-external-action-authority-matrix-contract',
  'workflow-response-status-authority-matrix-contract',
  'respondent-artifact-authority-matrix-contract',
])
const localSignInPaths = new Set([
  '/api/v1/auth/providers', '/api/v1/auth/login', '/api/v1/auth/magic-link',
  '/api/v1/auth/passkey', '/api/v1/auth/passkey/options',
  '/api/v1/auth/mfa/passkey', '/api/v1/auth/mfa/passkey/options',
  '/api/v1/me', '/api/v1/me/passkeys', '/api/v1/me/passkeys/options', '/api/v1/session/switch-tenant',
])
const localSignInCases = new Set([
  'local-organization-sign-in-authority-matrix-contract',
  'browser-passkey-authority-matrix-contract',
  'email-sign-in-authority-matrix-contract',
  'password-recovery-email-matrix-contract',
])
const federatedSignInCases = new Set([
  'oidc-sign-in-contract', 'keycloak-saml-session-contract', 'saml-portal-sign-in-contract',
])
const accountSecurityPaths = new Set([
  '/api/v1/auth/logout', '/api/v1/auth/mfa/verify',
  '/api/v1/me/password', '/api/v1/me/passkeys/{id}', '/api/v1/me/sessions', '/api/v1/me/totp',
])
const accountSecurityCases = new Set(['default-role-personal-security-contract', 'totp-enrollment-contract'])
const installationPaths = new Set(['/api/v1/setup', '/healthz', '/readyz', '/api/v1/openapi.json'])
const installationCases = new Set(['first-administrator-setup-contract', 'configured-http-discovery-contract'])
const browserDocumentPrefixes = ['/a/', '/e/', '/f/', '/l/', '/r/', '/s/', '/payments/checkout/return', '/_runtime/assets/', '/_modules/', '/_plugins/']
const browserDocumentCases = new Set([
  'respondent-runtime-documents-contract', 'respondent-embed-script-contract',
  'published-form-link-contract', 'runtime-domain-documents-contract',
  'respondent-payment-authority-matrix-contract',
])
const authorizationMatrices = {
  organization: { label: 'default organization roles', matches: (id: string) => id.startsWith('default-role-') },
  platform: { label: 'platform authority', matches: (id: string) => id === 'platform-authority-matrix-contract' },
  directory: { label: 'SCIM directory', matches: (id: string) => id === 'scim-directory-authority-matrix-contract' },
  mcp: { label: 'MCP tenant API key scope', matches: (id: string) => id === 'mcp-tenant-key-contract' },
  federatedSignIn: { label: 'federated organization scope', matches: (id: string) => federatedSignInCases.has(id) },
  accountSecurity: { label: 'own account security', matches: (id: string) => accountSecurityCases.has(id) },
  invitation: { label: 'organization invitation scope', matches: (id: string) => id === 'tenant-invitation-contract' },
  localSignIn: { label: 'local sign-in scope', matches: (id: string) => localSignInCases.has(id) },
  publicCapability: { label: 'public capability scope', matches: (id: string) => publicCapabilityCases.has(id) },
  installation: { label: 'installation setup and discovery', matches: (id: string) => installationCases.has(id) },
  browserDocuments: { label: 'public browser documents and assets', matches: (id: string) => browserDocumentCases.has(id) },
}

function applicableMatrix({ path, authentication }: v.infer<typeof matrixOperation>) {
  if (path === directoryPath || path.startsWith(directoryPath + '/')) return authorizationMatrices.directory
  if (path === mcpPath) return authorizationMatrices.mcp
  if (authentication === 'required') return authorizationMatrices.organization
  if (authentication === 'platform') return authorizationMatrices.platform
  if (path.startsWith('/api/v1/auth/oidc/') || path.startsWith('/api/v1/auth/saml/')) return authorizationMatrices.federatedSignIn
  if (localSignInPaths.has(path) || path.startsWith('/api/v1/auth/magic-link/') || path.startsWith('/api/v1/auth/password-recovery/')) return authorizationMatrices.localSignIn
  if (accountSecurityPaths.has(path) || path.startsWith('/api/v1/auth/mfa/totp/') ||
    path.startsWith('/api/v1/me/sessions/')) return authorizationMatrices.accountSecurity
  if (path.startsWith('/api/v1/invitations/')) return authorizationMatrices.invitation
  if (path.startsWith('/api/public/v1/') ||
    path.startsWith('/files/') || path === '/v/{verifyCode}') return authorizationMatrices.publicCapability
  if (installationPaths.has(path)) return authorizationMatrices.installation
  if (path === '/r' || path === '/embed.js' || browserDocumentPrefixes.some(prefix => path.startsWith(prefix))) {
    return authorizationMatrices.browserDocuments
  }
}

export function requireAuthorizationMatrixEvidence(input: unknown): number {
  const { operations } = matrixReport.parse(input)
  const missing: string[] = []
  for (const entry of operations) {
    const matrix = applicableMatrix(entry)
    const covered = matrix && authorizationCases.some(testCase => matrix.matches(testCase.id) && entry.evidence.includes(testCase.id)
      && testCase.operations.some(id => id === entry.operationId))
    if (!covered) missing.push(`${entry.method.toUpperCase()} ${entry.path} (${entry.operationId}): ${matrix?.label ?? 'unclassified operation'}`)
  }
  if (missing.length) throw new Error(['Packaged operations without a passing authorization matrix', ...missing].join('\n'))
  return operations.length
}

if (import.meta.main) {
  const [, , mode, input, output, ...shards] = process.argv
  const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'))
  if (mode === 'collect' && input && output && shards.length <= 1) {
    const collected = collectAuthorizationCases(await readJson(input), process.cwd(), resultSource.parse(shards[0] ?? 'postgres'))
    await writeFile(output, JSON.stringify(collected) + '\n')
  } else if (mode === 'report' && input && output && shards.length) {
    const report = buildAuthorizationEvidence(await readJson(input), await Promise.all(shards.map(readJson)))
    await writeFile(output, JSON.stringify(report, null, 2) + '\n')
    process.stdout.write(`Authorization evidence recorded for ${report.summary.withEvidence} of ${report.summary.operations} OpenAPI operations.\n`)
  } else if (mode === 'check' && input && !output) {
    requireOperationEvidence(await readJson(input))
  } else if (mode === 'check-matrices' && input && !output) {
    const count = requireAuthorizationMatrixEvidence(await readJson(input))
    process.stdout.write(`Authorization matrix evidence verified for ${count} packaged operations.\n`)
  } else if (mode === 'inventory-files' && !input) {
    process.stdout.write([...new Set(casesForSource('postgres').map(entry => entry.file))].sort().join('\n') + '\n')
  } else if (mode === 'check-test-inventory' && input && !output) {
    const count = requirePostgresAuthorizationTestInventory(await readJson(input), process.cwd())
    process.stdout.write(`Found ${count} PostgreSQL authorization tests in the collected inventory.\n`)
  } else {
    throw new Error('Usage: authorization-evidence.ts collect TEST_REPORT RESULTS [postgres|dedicated|keycloak] | report OPENAPI REPORT RESULTS... | check REPORT | check-matrices REPORT | inventory-files | check-test-inventory TEST_REPORT')
  }
}
