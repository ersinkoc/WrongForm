import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { authorizationCases } from './authorization-cases.js'
import { buildAuthorizationEvidence, collectAuthorizationCases, requireOperationEvidence, requireAuthorizationMatrixEvidence,
  requirePostgresAuthorizationTestInventory } from './authorization-evidence.js'

const root = resolve('fixture-workspace')
const ids = authorizationCases.map(testCase => testCase.id)
const mapped = [...new Set(authorizationCases.flatMap(testCase => testCase.operations))]
const spec = (names: readonly string[]) => ({
  openapi: '3.1.2',
  paths: Object.fromEntries(names.map((operationId, index) => [`/operations/${index}`, {
    parameters: [],
    get: { operationId, 'x-wrongform-authentication': 'required' },
  }])),
})

test('records only the exact passing file and title from the shard', () => {
  const [entry] = authorizationCases
  const name = resolve(root, entry.file)
  const pass = { title: entry.title, status: 'passed', failureMessages: ['do not copy raw output'] }
  const report = { testResults: [
    { name, assertionResults: [pass, { title: 'different test', status: 'passed' }] },
    { name: resolve(root, 'unrelated', entry.file), assertionResults: [pass] },
  ] }
  expect(collectAuthorizationCases(report, root)).toEqual([entry.id])
  expect(() => collectAuthorizationCases({ testResults: [{ name, assertionResults: [pass, pass] }] }, root))
    .toThrow('Repeated authorization result')
  expect(() => collectAuthorizationCases({ testResults: [{ name, assertionResults: [{ ...pass, status: 'pending' }] }] }, root))
    .toThrow('Authorization case did not pass')
})

test('requires one collected PostgreSQL test at each registered file and title', () => {
  const entries = authorizationCases.filter(entry => !('source' in entry))
  const files = new Map<string, { title: string; status: string }[]>()
  for (const entry of entries) {
    const name = resolve(root, entry.file)
    const assertions = files.get(name) ?? []
    assertions.push({ title: entry.title, status: 'pending' })
    files.set(name, assertions)
  }
  const testResults = [...files].map(([name, assertionResults]) => ({ name, assertionResults }))
  expect(requirePostgresAuthorizationTestInventory({ testResults }, root)).toBe(entries.length)
  const [first, ...later] = testResults
  const assertion = first?.assertionResults[0]
  if (!first || !assertion) expect.unreachable('Expected the first PostgreSQL authorization fixture')
  const [entry] = authorizationCases
  expect(() => requirePostgresAuthorizationTestInventory({ testResults: [
    { ...first, assertionResults: [{ ...assertion, title: 'renamed test' }, ...first.assertionResults.slice(1)] }, ...later,
  ] }, root)).toThrow('Missing PostgreSQL authorization test: ' + entry.id)
  expect(() => requirePostgresAuthorizationTestInventory({ testResults: [
    { ...first, assertionResults: [...first.assertionResults, assertion] }, ...later,
  ] }, root)).toThrow('Repeated authorization result: ' + entry.id)
})

test('joins both shards and shows operations without recorded evidence', () => {
  const caseLocations = authorizationCases.map(({ file, title }) => JSON.stringify([file, title]))
  expect(new Set(caseLocations).size).toBe(authorizationCases.length)
  const report = buildAuthorizationEvidence(spec([...mapped, 'unmappedOperation']), [ids.slice(0, 1), ids.slice(1)])
  expect(report.summary).toEqual({ operations: mapped.length + 1, withEvidence: mapped.length, withoutEvidence: 1 })
  expect(report.operations.find(entry => entry.operationId === 'getForm')).toMatchObject({
    method: 'get', authentication: 'required', evidence: ['default-role-contract', 'workspace-grant-contract', 'form-library-contract'],
  })
  expect(report.operations.find(entry => entry.operationId === 'downloadPrivacyExport')?.evidence)
    .toEqual(['privacy-archive-shared-contract', 'privacy-archive-assigned-contract', 'default-role-privacy-contract'])
  expect(report.operations.find(entry => entry.operationId === 'headPrivacyExportContent')?.evidence)
    .toEqual(['privacy-archive-shared-contract', 'privacy-archive-assigned-contract', 'default-role-privacy-contract'])
  expect(report.operations.find(entry => entry.operationId === 'readScimSchemas')?.evidence)
    .toEqual(['scim-directory-authority-matrix-contract', 'scim-directory-contract'])
  expect(report.operations.find(entry => entry.operationId === 'replaceScimUser')?.evidence)
    .toContain('scim-directory-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'closeScimGroup')?.evidence)
    .toContain('scim-directory-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'describeRespondentUpload')?.evidence)
    .toEqual(['respondent-file-authority-matrix-contract', 'respondent-upload-contract'])
  expect(report.operations.find(entry => entry.operationId === 'removeRespondentAttachment')?.evidence)
    .toContain('respondent-file-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'headPrivateFile')?.evidence)
    .toContain('respondent-file-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'downloadRespondentReceiptDocument')?.evidence)
    .toEqual(['respondent-artifact-authority-matrix-contract', 'respondent-receipt-document-contract', 'respondent-receipt-assigned-contract'])
  expect(report.operations.find(entry => entry.operationId === 'getSavedView')?.evidence)
    .toEqual(['default-role-inbox-contract', 'form-saved-view-contract'])
  expect(report.operations.find(entry => entry.operationId === 'previewPdfOverlayPage')?.evidence)
    .toEqual(['default-role-document-contract', 'pdf-overlay-authoring-shared-contract', 'pdf-overlay-authoring-assigned-contract'])
  expect(report.operations.find(entry => entry.operationId === 'getTenantScriptVersion')?.evidence)
    .toEqual(['default-role-tenant-configuration-contract', 'tenant-script-version-contract'])
  expect(report.operations.find(entry => entry.operationId === 'initializeTenantResponseKey')?.evidence)
    .toContain('default-role-tenant-configuration-contract')
  expect(report.operations.find(entry => entry.operationId === 'updateTenantSmtp')?.evidence)
    .toContain('default-role-tenant-configuration-contract')
  expect(report.operations.find(entry => entry.operationId === 'testAiConnection')?.evidence)
    .toContain('default-role-ai-settings-totp-contract')
  expect(report.operations.find(entry => entry.operationId === 'getAiUsageReport')?.evidence)
    .toContain('default-role-ai-settings-totp-contract')
  expect(report.operations.find(entry => entry.operationId === 'startOwnTotpEnrollment')?.evidence)
    .toContain('default-role-ai-settings-totp-contract')
  expect(report.operations.find(entry => entry.operationId === 'generateAiForm')?.evidence)
    .toContain('default-role-builder-ai-contract')
  expect(report.operations.find(entry => entry.operationId === 'proposeFormPdfTemplate')?.evidence)
    .toContain('default-role-builder-ai-contract')
  expect(report.operations.find(entry => entry.operationId === 'startBuilderAiThread')?.evidence)
    .toContain('default-role-builder-ai-contract')
  expect(report.operations.find(entry => entry.operationId === 'askFormAggregate')?.evidence)
    .toContain('default-role-submission-ai-contract')
  expect(report.operations.find(entry => entry.operationId === 'getSubmissionDocumentInsight')?.evidence)
    .toContain('default-role-submission-ai-contract')
  expect(report.operations.find(entry => entry.operationId === 'getPlatformTenant')?.evidence)
    .toContain('platform-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'approvePlatformPluginPermissions')?.evidence)
    .toContain('platform-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'changeAccountPassword')?.evidence)
    .toContain('default-role-personal-security-contract')
  expect(report.operations.find(entry => entry.operationId === 'revokePasskey')?.evidence)
    .toContain('default-role-personal-security-contract')
  expect(report.operations.find(entry => entry.operationId === 'removeOwnTotp')?.evidence)
    .toContain('default-role-personal-security-contract')
  expect(report.operations.find(entry => entry.operationId === 'releaseTenantLegalHold')?.evidence)
    .toEqual(['default-role-privacy-contract', 'legal-hold-shared-contract', 'legal-hold-assigned-contract'])
  expect(report.operations.find(entry => entry.operationId === 'revokeOrganizationMemberSessions')?.evidence)
    .toEqual(['default-role-member-administration-contract', 'tenant-member-session-contract'])
  expect(report.operations.find(entry => entry.operationId === 'importDatasetRows')?.evidence)
    .toContain('default-role-form-resource-contract')
  expect(report.operations.find(entry => entry.operationId === 'getThemeMediaLink')?.evidence)
    .toContain('default-role-form-resource-contract')
  expect(report.operations.find(entry => entry.operationId === 'redeliverWebhook')?.evidence)
    .toContain('default-role-integration-contract')
  expect(report.operations.find(entry => entry.operationId === 'putTenantPluginSecret')?.evidence)
    .toContain('default-role-integration-contract')
  expect(report.operations.find(entry => entry.operationId === 'getTenantUsage')?.evidence)
    .toContain('default-role-organization-policy-contract')
  expect(report.operations.find(entry => entry.operationId === 'changeTenantMfaPolicy')?.evidence)
    .toContain('default-role-organization-policy-contract')
  expect(report.operations.find(entry => entry.operationId === 'verifyTenantDomain')?.evidence)
    .toContain('default-role-organization-policy-contract')
  expect(report.operations.find(entry => entry.operationId === 'createWorkspaceGrant')?.evidence)
    .toContain('default-role-organization-policy-contract')
  expect(report.operations.find(entry => entry.operationId === 'readFormTemplate')?.evidence)
    .toContain('default-role-form-resource-contract')
  expect(report.operations.find(entry => entry.operationId === 'archiveBlock')?.evidence)
    .toContain('default-role-form-resource-contract')
  expect(report.operations.find(entry => entry.operationId === 'readSamlProviderMetadata')?.evidence)
    .toContain('default-role-federation-contract')
  expect(report.operations.find(entry => entry.operationId === 'updateScimRoleMapping')?.evidence)
    .toContain('default-role-federation-contract')
  expect(report.operations.find(entry => entry.operationId === 'retryWorkflowStep')?.evidence)
    .toContain('default-role-workflow-execution-contract')
  expect(report.operations.find(entry => entry.operationId === 'approveWorkflowTasks')?.evidence)
    .toContain('default-role-workflow-execution-contract')
  expect(report.operations.find(entry => entry.operationId === 'renderDocumentTemplatePreview')?.evidence)
    .toContain('default-role-document-contract')
  expect(report.operations.find(entry => entry.operationId === 'getDocumentRenderJob')?.evidence)
    .toContain('default-role-document-contract')
  expect(report.operations.find(entry => entry.operationId === 'renderDraftPrintPreview')?.evidence)
    .toContain('default-role-document-contract')
  expect(report.operations.find(entry => entry.operationId === 'uploadDigitizeDocxSource')?.evidence)
    .toContain('default-role-digitization-contract')
  expect(report.operations.find(entry => entry.operationId === 'streamDigitizeJob')?.evidence)
    .toContain('default-role-digitization-contract')
  expect(report.operations.find(entry => entry.operationId === 'prepareDigitizedOverlay')?.evidence)
    .toContain('default-role-digitization-contract')
  expect(report.operations.find(entry => entry.operationId === 'createBulkFormAccessLinks')?.evidence)
    .toContain('default-role-form-collaboration-contract')
  expect(report.operations.find(entry => entry.operationId === 'getFormMediaLink')?.evidence)
    .toContain('default-role-form-collaboration-contract')
  expect(report.operations.find(entry => entry.operationId === 'getDocumentBatchLink')?.evidence)
    .toEqual(['default-role-output-contract', 'document-batch-shared-contract', 'document-batch-assigned-contract'])
  expect(report.operations.find(entry => entry.operationId === 'headDocumentBatchContent')?.evidence)
    .toEqual(['default-role-output-contract', 'document-batch-shared-contract', 'document-batch-assigned-contract'])
  expect(report.operations.find(entry => entry.operationId === 'getResponseExportContent')?.evidence)
    .toContain('default-role-output-contract')
  expect(report.operations.find(entry => entry.operationId === 'openRespondentResumeWithoutLink')?.evidence)
    .toEqual(['respondent-runtime-documents-contract'])
  expect(report.operations.find(entry => entry.operationId === 'startRespondentSession')?.evidence)
    .toContain('respondent-session-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'readRespondentDatasetOptions')?.evidence)
    .toContain('respondent-session-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'submitRespondentForm')?.evidence)
    .toContain('respondent-session-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'checkRespondentVerification')?.evidence)
    .toContain('respondent-contact-recovery-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'refreshRespondentResumeLink')?.evidence)
    .toContain('respondent-contact-recovery-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'redeemRespondentResumeLink')?.evidence)
    .toContain('respondent-contact-recovery-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'authorizeEmailedCorrectionWithBearer')?.evidence)
    .toContain('response-correction-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'readRespondentEditOptions')?.evidence)
    .toContain('response-correction-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'validateRespondentEditFieldWithBearer')?.evidence)
    .toContain('response-correction-authority-matrix-contract')
  expect(report.operations.find(entry => entry.operationId === 'updateExportSchedule')?.evidence)
    .toEqual(['default-role-inbox-contract', 'form-export-schedule-assigned-contract'])
  expect(report.operations.find(entry => entry.operationId === 'markNotificationRead')?.evidence)
    .toContain('default-role-inbox-contract')
  expect(report.operations.find(entry => entry.operationId === 'runInboxAction')?.evidence)
    .toContain('default-role-inbox-contract')
  expect(report.operations.find(entry => entry.operationId === 'hideSubmission')?.evidence)
    .toContain('default-role-inbox-contract')
  expect(report.operations.find(entry => entry.operationId === 'readSubmissionEditOptions')?.evidence)
    .toContain('default-role-response-edit-contract')
  expect(report.operations.find(entry => entry.operationId === 'headSubmissionAttachment')?.evidence)
    .toContain('default-role-response-edit-contract')
  expect(report.operations.find(entry => entry.operationId === 'verifyPasskeyMfa')?.evidence)
    .toEqual(['packaged-passkey-contract', 'browser-passkey-authority-matrix-contract'])
  expect(report.operations.find(entry => entry.operationId === 'unmappedOperation')?.evidence).toEqual([])
  expect(report.cases).toEqual(authorizationCases)
})

test('requires a passing case for every packaged operation', () => {
  const complete = buildAuthorizationEvidence(spec(mapped), [ids])
  expect(() => requireOperationEvidence(complete)).not.toThrow()
  const incomplete = buildAuthorizationEvidence(spec([...mapped, 'unmappedOperation', 'anotherUnmappedOperation']), [ids])
  expect(() => requireOperationEvidence(incomplete)).toThrow(
    `Packaged operations without a passing authorization case\nGET /operations/${mapped.length + 1} (anotherUnmappedOperation)\nGET /operations/${mapped.length} (unmappedOperation)`,
  )
  expect(() => requireOperationEvidence({ operations: [] })).toThrow()
})

const matrixOperations = [
  { method: 'get', path: '/api/v1/forms/{id}', operationId: 'getForm', authentication: 'required',
    evidence: ['default-role-contract', 'form-library-contract'] },
  { method: 'get', path: '/api/platform/v1/plans', operationId: 'listPlatformPlans', authentication: 'platform',
    evidence: ['platform-authority-matrix-contract', 'platform-tenancy-contract'] },
  { method: 'get', path: '/api/v1/plugins/auth-scim/v2/Schemas', operationId: 'readScimSchemas', authentication: 'none',
    evidence: ['scim-directory-authority-matrix-contract', 'scim-directory-contract'] },
  { method: 'get', path: '/healthz', operationId: 'getLiveness', authentication: 'none',
    evidence: ['configured-http-discovery-contract'] },
] as const

test('requires the applicable packaged matrix, including installation discovery', () => {
  expect(requireAuthorizationMatrixEvidence({ operations: matrixOperations })).toBe(4)
  const operations = matrixOperations.map(entry => ({ ...entry, evidence: entry.evidence.slice(-1) }))
  expect(() => requireOperationEvidence({ operations })).not.toThrow()
  expect(() => requireAuthorizationMatrixEvidence({ operations })).toThrow([
    'Packaged operations without a passing authorization matrix',
    'GET /api/v1/forms/{id} (getForm): default organization roles',
    'GET /api/platform/v1/plans (listPlatformPlans): platform authority',
    'GET /api/v1/plugins/auth-scim/v2/Schemas (readScimSchemas): SCIM directory',
  ].join('\n'))
})

test('requires a role matrix in addition to consent evidence for all Google Sheets operations', () => {
  const operations = [
    ['get', '/api/v1/tenant/google-sheets', 'getGoogleSheetsConnection'],
    ['post', '/api/v1/tenant/google-sheets/authorize', 'authorizeGoogleSheetsConnection'],
    ['get', '/api/v1/tenant/google-sheets/oauth/callback', 'completeGoogleSheetsConnection'],
    ['get', '/api/v1/tenant/google-sheets/tabs', 'listGoogleSheetsTabs'],
    ['get', '/api/v1/forms/{id}/google-sheets', 'getFormGoogleSheetsMapping'],
    ['put', '/api/v1/forms/{id}/google-sheets', 'saveFormGoogleSheetsMapping'],
  ].map(([method, path, operationId]) => ({ method, path, operationId, authentication: 'required',
    evidence: ['google-sheets-tenant-consent-contract', 'default-role-google-sheets-contract'] }))
  expect(requireAuthorizationMatrixEvidence({ operations })).toBe(6)
  expect(() => requireAuthorizationMatrixEvidence({ operations: operations.map(entry => ({ ...entry, evidence: entry.evidence.slice(0, 1) })) }))
    .toThrow('default organization roles')
})

test('requires operation-specific browser and setup results and rejects unclassified paths', () => {
  const operations = [
    { method: 'get', path: '/_runtime/assets/{file}', operationId: 'getRuntimeAsset', authentication: 'none',
      evidence: ['respondent-runtime-documents-contract'] },
    { method: 'post', path: '/api/v1/setup', operationId: 'createFirstAdministrator', authentication: 'none',
      evidence: ['first-administrator-setup-contract'] },
  ]
  expect(requireAuthorizationMatrixEvidence({ operations })).toBe(2)
  expect(() => requireAuthorizationMatrixEvidence({ operations: [
    { ...operations[0], evidence: ['respondent-embed-script-contract'] },
    { ...operations[1], evidence: ['configured-http-discovery-contract'] },
    { method: 'get', path: '/future', operationId: 'openFutureDocument', authentication: 'none',
      evidence: ['respondent-runtime-documents-contract'] },
  ] })).toThrow([
    'Packaged operations without a passing authorization matrix',
    'GET /_runtime/assets/{file} (getRuntimeAsset): public browser documents and assets',
    'POST /api/v1/setup (createFirstAdministrator): installation setup and discovery',
    'GET /future (openFutureDocument): unclassified operation',
  ].join('\n'))
})

test('rejects unknown case references and matrices for another operation', () => {
  const [detail] = matrixOperations
  for (const id of ['default-role-unknown', 'default-role-submission-ai-contract']) {
    expect(() => requireAuthorizationMatrixEvidence({ operations: [{ ...detail, evidence: [id] }] })).toThrow('default organization roles')
  }
  expect(() => requireAuthorizationMatrixEvidence({ operations: [{ ...detail, authentication: undefined }] })).toThrow()
})

test('requires scoped evidence for respondent APIs, signed files and document verification', () => {
  const operations = [
    { method: 'get', path: '/api/public/v1/sessions/{id}', operationId: 'readRespondentSession', authentication: 'none',
      evidence: ['respondent-session-authority-matrix-contract'] },
    { method: 'head', path: '/files/{fileId}', operationId: 'headPrivateFile', authentication: 'none',
      evidence: ['respondent-artifact-authority-matrix-contract'] },
    { method: 'get', path: '/v/{verifyCode}', operationId: 'openDocumentVerification', authentication: 'none',
      evidence: ['respondent-artifact-authority-matrix-contract'] },
    { method: 'get', path: '/api/public/v1/pow/challenge', operationId: 'getRespondentProofChallenge', authentication: 'none',
      evidence: ['respondent-proof-authority-matrix-contract'] },
  ] as const
  expect(requireAuthorizationMatrixEvidence({ operations })).toBe(4)
  const [session, file, verification, proof] = operations
  const genericEvidence = [
    { ...session, evidence: ['respondent-bootstrap-contract'] },
    { ...file, evidence: ['respondent-session-authority-matrix-contract'] },
    { ...verification, evidence: ['document-access-shared-contract'] },
    { ...proof, evidence: ['respondent-session-authority-matrix-contract'] },
  ]
  expect(() => requireAuthorizationMatrixEvidence({ operations: genericEvidence })).toThrow([
    'Packaged operations without a passing authorization matrix',
    'GET /api/public/v1/sessions/{id} (readRespondentSession): public capability scope',
    'HEAD /files/{fileId} (headPrivateFile): public capability scope',
    'GET /v/{verifyCode} (openDocumentVerification): public capability scope',
    'GET /api/public/v1/pow/challenge (getRespondentProofChallenge): public capability scope',
  ].join('\n'))
  expect(() => requireOperationEvidence({ operations: [{ ...proof, evidence: [] }] })).toThrow('getRespondentProofChallenge')
})

test('requires a matching two-account matrix for local sign-in operations', () => {
  const operations = [
    { method: 'post', path: '/api/v1/auth/login', operationId: 'loginWithPassword', authentication: 'none',
      evidence: ['local-organization-sign-in-authority-matrix-contract'] },
    { method: 'post', path: '/api/v1/auth/mfa/passkey', operationId: 'verifyPasskeyMfa', authentication: 'none',
      evidence: ['browser-passkey-authority-matrix-contract'] },
    { method: 'post', path: '/api/v1/auth/magic-link/{token}', operationId: 'redeemMagicLink', authentication: 'none',
      evidence: ['email-sign-in-authority-matrix-contract'] },
  ] as const
  expect(requireAuthorizationMatrixEvidence({ operations })).toBe(3)
  const [password, passkey, email] = operations
  expect(() => requireAuthorizationMatrixEvidence({ operations: [
    { ...password, evidence: ['password-sign-in-contract'] },
    { ...passkey, evidence: ['packaged-passkey-contract'] },
    { ...email, evidence: ['browser-passkey-authority-matrix-contract'] },
  ] })).toThrow([
    'Packaged operations without a passing authorization matrix',
    'POST /api/v1/auth/login (loginWithPassword): local sign-in scope',
    'POST /api/v1/auth/mfa/passkey (verifyPasskeyMfa): local sign-in scope',
    'POST /api/v1/auth/magic-link/{token} (redeemMagicLink): local sign-in scope',
  ].join('\n'))
})

test('requires the relevant organization matrix for OIDC and SAML sign-in', () => {
  const operations = [
    { method: 'get', path: '/api/v1/auth/oidc/{id}/callback', operationId: 'finishOidcSignIn', authentication: 'none',
      evidence: ['oidc-sign-in-contract'] },
    { method: 'post', path: '/api/v1/auth/saml/{id}/acs', operationId: 'finishSamlSignIn', authentication: 'none',
      evidence: ['keycloak-saml-session-contract'] },
    { method: 'post', path: '/api/v1/auth/saml/{id}/portal/confirm', operationId: 'confirmSamlPortalSignIn', authentication: 'none',
      evidence: ['saml-portal-sign-in-contract'] },
  ] as const
  expect(requireAuthorizationMatrixEvidence({ operations })).toBe(3)
  const [oidc, saml, portal] = operations
  expect(() => requireAuthorizationMatrixEvidence({ operations: [
    { ...oidc, evidence: ['local-organization-sign-in-authority-matrix-contract'] },
    { ...saml, evidence: ['saml-portal-sign-in-contract'] },
    { ...portal, evidence: ['keycloak-saml-session-contract'] },
  ] })).toThrow([
    'Packaged operations without a passing authorization matrix',
    'GET /api/v1/auth/oidc/{id}/callback (finishOidcSignIn): federated organization scope',
    'POST /api/v1/auth/saml/{id}/acs (finishSamlSignIn): federated organization scope',
    'POST /api/v1/auth/saml/{id}/portal/confirm (confirmSamlPortalSignIn): federated organization scope',
  ].join('\n'))
})

test('requires own-account and organization-invitation evidence', () => {
  const operations = [
    { method: 'post', path: '/api/v1/me/password', operationId: 'changeAccountPassword', authentication: 'none',
      evidence: ['default-role-personal-security-contract'] },
    { method: 'post', path: '/api/v1/auth/mfa/verify', operationId: 'verifyMfa', authentication: 'none',
      evidence: ['totp-enrollment-contract'] },
    { method: 'post', path: '/api/v1/invitations/{token}/accept', operationId: 'acceptTenantInvitation', authentication: 'none',
      evidence: ['tenant-invitation-contract'] },
    { method: 'post', path: '/api/v1/invitations/accept', operationId: 'acceptTenantInvitationWithProof', authentication: 'none',
      evidence: ['tenant-invitation-contract'] },
  ] as const
  expect(requireAuthorizationMatrixEvidence({ operations })).toBe(4)
  const [password, mfa, legacyInvitation, invitation] = operations
  expect(() => requireAuthorizationMatrixEvidence({ operations: [
    { ...password, evidence: ['account-password-contract'] },
    { ...mfa, evidence: ['default-role-personal-security-contract'] },
    { ...legacyInvitation, evidence: ['default-role-member-administration-contract'] },
    { ...invitation, evidence: ['default-role-member-administration-contract'] },
  ] })).toThrow([
    'Packaged operations without a passing authorization matrix',
    'POST /api/v1/me/password (changeAccountPassword): own account security',
    'POST /api/v1/auth/mfa/verify (verifyMfa): own account security',
    'POST /api/v1/invitations/{token}/accept (acceptTenantInvitation): organization invitation scope',
    'POST /api/v1/invitations/accept (acceptTenantInvitationWithProof): organization invitation scope',
  ].join('\n'))
})

test('requires a passing result from the designated specialized test source', () => {
  const entry = authorizationCases.find(testCase => testCase.id === 'keycloak-saml-session-contract') ?? expect.unreachable()
  const result = (status: string) => ({
    testResults: [{ name: resolve(root, entry.file), assertionResults: [{ status, title: entry.title }] }],
  })
  expect(collectAuthorizationCases(result('skipped'), root)).toEqual([])
  expect(collectAuthorizationCases(result('passed'), root, 'dedicated')).toEqual([])
  expect(collectAuthorizationCases(result('passed'), root, 'keycloak')).toEqual([entry.id])
  expect(() => collectAuthorizationCases(result('skipped'), root, 'keycloak')).toThrow('Authorization case did not pass')
})

test('rejects missing and duplicate results and stale operation mappings', () => {
  const complete = spec(mapped)
  expect(() => buildAuthorizationEvidence(complete, [ids.slice(1)])).toThrow('Missing passing authorization case')
  expect(() => buildAuthorizationEvidence(complete, [ids, ids])).toThrow('Repeated authorization result')
  expect(() => buildAuthorizationEvidence(complete, [[...ids, 'unknown']])).toThrow('Unknown authorization case')
  expect(() => buildAuthorizationEvidence(spec(mapped.slice(1)), [ids])).toThrow('missing OpenAPI operation')
  expect(() => buildAuthorizationEvidence(spec(['getForm', 'getForm']), [ids])).toThrow('Repeated OpenAPI operation')
})

test('requires tenant API key authority evidence for every MCP operation', () => {
  const operations = [
    { operationId: 'callMcp', method: 'post' },
    { operationId: 'readMcpStream', method: 'get' },
    { operationId: 'closeMcpSession', method: 'delete' },
  ].map(operation => ({ ...operation, path: '/api/v1/plugins/mcp/mcp', authentication: 'required',
    evidence: ['mcp-tenant-key-contract'] }))
  expect(requireAuthorizationMatrixEvidence({ operations })).toBe(3)
  expect(() => requireAuthorizationMatrixEvidence({ operations: operations.map(operation =>
    ({ ...operation, evidence: ['default-role-contract'] })) })).toThrow('MCP tenant API key scope')
})
