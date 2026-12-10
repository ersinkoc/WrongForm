import { readFile, writeFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { v } from '@oxog/vld'

export const authorizationCases = [
  {
    id: 'default-role-contract',
    file: 'packages/postgres/src/permissions.integration.test.ts',
    title: 'enforces management and inbox permissions for every default role in both organizations',
    scenario: 'Two organizations, five default roles, response permissions and requester-owned export jobs.',
    operations: ['getForm', 'listFormWorkspaceOptions', 'getTenantSettings', 'listTenantMembers', 'listTenantRoles',
      'listFormSubmissions', 'getSubmission', 'updateSubmissionMetadata', 'addSubmissionNote', 'listFormResponseExports', 'getResponseExport'],
  },
  {
    id: 'workspace-grant-contract',
    file: 'packages/postgres/src/tenant-workspaces.integration.test.ts',
    title: 'manages rooted workspaces and the effective scope of active grants',
    scenario: 'Workspace administration, inherited grants, form moves and revocation in an existing session.',
    operations: ['listTenantWorkspaces', 'createTenantWorkspace', 'getTenantWorkspace', 'updateTenantWorkspace', 'archiveTenantWorkspace',
      'listWorkspaceGrants', 'createWorkspaceGrant', 'getWorkspaceGrant', 'updateWorkspaceGrant', 'revokeWorkspaceGrant',
      'createForm', 'getForm', 'updateForm'],
  },
  {
    id: 'response-export-contract',
    file: 'packages/postgres/src/export-api.integration.test.ts',
    title: 'creates and downloads only an authenticated requester’s current export',
    scenario: 'Requester ownership, active permissions, ready and expired files, legacy grants and authenticated streaming.',
    operations: ['createResponseExport', 'listFormResponseExports', 'getResponseExport', 'getResponseExportLink',
      'downloadResponseExport', 'getResponseExportContent', 'headResponseExportContent'],
  },
  {
    id: 'form-library-contract',
    file: 'packages/postgres/src/forms.integration.test.ts',
    title: 'manages forms through tenant and workspace scoped HTTP routes',
    scenario: 'Scoped listing, form creation, duplication and archival, and access to system and organization templates.',
    operations: ['listForms', 'listFormWorkspaceOptions', 'listReadableFormWorkspaces', 'createForm', 'getForm', 'updateForm',
      'duplicateForm', 'archiveForm', 'listFormTemplates', 'readFormTemplate'],
  },
  {
    id: 'tenant-key-contract',
    file: 'packages/postgres/src/tenant-api-keys.integration.test.ts',
    title: 'issues tenant keys, protects their replay and resolves the current effective scopes',
    scenario: 'Tenant session requirements, limited roles, replay, key expiry policy and revocation.',
    operations: ['listTenantApiKeys', 'createTenantApiKey', 'revokeTenantApiKey', 'readTenantApiKeyPolicy',
      'updateTenantApiKeyPolicy', 'listTenantRoles'],
  },
  {
    id: 'tenant-member-contract',
    file: 'packages/postgres/src/tenant-members.integration.test.ts',
    title: 'manages current tenant members and closes their access without losing the last owner',
    scenario: 'Membership reads, role changes, revocation of access and preservation of the final owner.',
    operations: ['listTenantMembers', 'getTenantMember', 'updateTenantMember', 'removeTenantMember'],
  },
  {
    id: 'tenant-role-contract',
    file: 'packages/postgres/src/tenant-roles.integration.test.ts',
    title: 'manages tenant roles with scoped grants, revisions and safe archival',
    scenario: 'Scoped role listing, delegation, revisions and protection of system or assigned roles.',
    operations: ['listTenantRoles', 'createTenantRole', 'getTenantRole', 'updateTenantRole', 'archiveTenantRole'],
  },
] as const

const vitestReport = v.object({ testResults: v.array(v.object({
  name: v.string(),
  assertionResults: v.array(v.object({ title: v.string(), status: v.string() })),
})) })
const document = v.object({
  openapi: v.string().regex(/^3\.1\.\d+$/u),
  paths: v.record(v.string(), v.record(v.string(), v.unknown())),
})
const operation = v.object({
  operationId: v.string().min(1),
  'x-wrongform-authentication': v.enum(['none', 'optional', 'required', 'platform']),
})
const caseIds = v.array(v.string())
const httpMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'])

export function collectAuthorizationCases(input: unknown, root: string): string[] {
  const { testResults } = vitestReport.parse(input)
  const observed = new Set<string>()
  for (const { name, assertionResults } of testResults) {
    const file = relative(root, name).replaceAll('\\', '/')
    for (const { title, status } of assertionResults) {
      const testCase = authorizationCases.find(entry => entry.file === file && entry.title === title)
      if (!testCase) continue
      if (observed.has(testCase.id)) throw new Error(`Repeated authorization result: ${testCase.id}`)
      if (status !== 'passed') throw new Error(`Authorization case did not pass: ${testCase.id}`)
      observed.add(testCase.id)
    }
  }
  return [...observed].sort()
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
  const { openapi, paths } = document.parse(input)
  const seen = new Set<string>()
  const operations = Object.entries(paths).flatMap(([path, item]) =>
    Object.entries(item).filter(([method]) => httpMethods.has(method)).map(([method, raw]) => {
      const { operationId, 'x-wrongform-authentication': authentication } = operation.parse(raw)
      if (seen.has(operationId)) throw new Error(`Repeated OpenAPI operation: ${operationId}`)
      seen.add(operationId)
      return { operationId, method, path, authentication, evidence: byOperation.get(operationId) ?? [] }
    }),
  ).sort((left, right) => left.operationId.localeCompare(right.operationId, 'en'))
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

if (import.meta.main) {
  const [, , mode, input, output, ...shards] = process.argv
  const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'))
  if (mode === 'collect' && input && output && !shards.length) {
    const collected = collectAuthorizationCases(await readJson(input), process.cwd())
    await writeFile(output, JSON.stringify(collected) + '\n')
  } else if (mode === 'report' && input && output && shards.length) {
    const report = buildAuthorizationEvidence(await readJson(input), await Promise.all(shards.map(readJson)))
    await writeFile(output, JSON.stringify(report, null, 2) + '\n')
    process.stdout.write(`Authorization evidence recorded for ${report.summary.withEvidence} of ${report.summary.operations} OpenAPI operations.\n`)
  } else {
    throw new Error('Usage: authorization-evidence.ts collect TEST_REPORT RESULTS | report OPENAPI REPORT RESULTS...')
  }
}
