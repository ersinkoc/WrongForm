import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'

const record = v.record(v.string(), v.unknown())
const content = v.object({ content: record.optional() })
const parameter = v.object({ name: v.string(), in: v.enum(['path', 'query', 'header', 'cookie']) })
const operation = v.object({
  operationId: v.string().min(1), parameters: v.array(v.unknown()).optional(),
  requestBody: v.unknown().optional(), responses: record,
})
const document = v.object({ openapi: v.string().regex(/^3\.1\.\d+$/u), paths: v.record(v.string(), record) })
const httpMethods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'])
const credentialName = /token|^sig$|proof|secret|password|^code$|^state$|^verifyCode$/iu

// Addresses that still carry a capability. New operations must send it in a header or a request body.
const addressCapabilities = new Set([
  // Providers return their one-time code and state in the callback address.
  'completeGoogleSheetsConnection', 'finishOidcSignIn',
  // Printed documents carry the verification code, and token form links are shared as addresses.
  'openDocumentVerification', 'getDocumentVerification', 'checkDocumentVerification', 'getDocumentVerificationLogo', 'openTokenFormLink',
  // Short-lived signed downloads.
  'downloadRespondentReceiptDocument', 'downloadResponseExport', 'downloadDocument', 'downloadDocumentBatch', 'downloadPrivacyExport',
  // Links issued before proofs moved to browser fragments, headers and request bodies.
  'acceptTenantInvitation', 'showMagicLinkConfirmation', 'redeemMagicLink', 'openRespondentResumeLink',
  'openWorkflowTracking', 'readWorkflowTracking', 'refreshWorkflowTracking',
  'openWorkflowAction', 'readWorkflowAction', 'submitWorkflowAction', 'refreshWorkflowAction',
  'openRespondentEditPage', 'readRespondentEdit', 'saveRespondentEdit', 'authorizeEmailedCorrection', 'refreshEmailedCorrection',
  'readRespondentEditOptions', 'validateRespondentEditField',
])

function resolver(root: unknown) {
  return function resolve(value: unknown): unknown {
    let current = value
    for (let depth = 0; depth < 32; depth++) {
      const reference = record.safeParse(current).data?.$ref
      if (typeof reference !== 'string') return current
      if (!reference.startsWith('#/')) throw new Error(`Unsupported OpenAPI reference: ${reference}`)
      let target: unknown = root
      for (const part of reference.slice(2).split('/')) {
        const key = decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~')
        target = Array.isArray(target) ? target[Number(key)] : record.parse(target)[key]
      }
      current = target
    }
    throw new Error('Unresolved OpenAPI reference chain')
  }
}

function openObjects(schema: unknown, resolve: (value: unknown) => unknown): string[] {
  const seen = new Set<unknown>()
  const found: string[] = []
  function visit(value: unknown, path: string) {
    const current = resolve(value)
    if (typeof current !== 'object' || current === null || seen.has(current)) return
    seen.add(current)
    const fields = record.parse(current)
    const properties = record.safeParse(fields.properties).data
    if (properties && fields.additionalProperties !== false) found.push(path || '(root)')
    for (const [name, child] of Object.entries(properties ?? {})) visit(child, `${path}.${name}`)
    for (const key of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) {
      const children = fields[key]
      if (Array.isArray(children)) for (const child of children) visit(child, path)
    }
    visit(fields.items, `${path}[]`)
    visit(fields.additionalProperties, `${path}[]`)
  }
  visit(schema, '')
  return found
}

export function inspectHttpContract(input: unknown, capabilities: ReadonlySet<string> = addressCapabilities) {
  const { paths } = document.parse(input)
  const resolve = resolver(input)
  const problems: string[] = []
  const used = new Set<string>()
  let operations = 0
  for (const [path, item] of Object.entries(paths)) {
    const shared = v.array(v.unknown()).optional().parse(item.parameters) ?? []
    for (const [method, raw] of Object.entries(item)) {
      if (!httpMethods.has(method)) continue
      const { operationId, parameters = [], requestBody, responses } = operation.parse(raw)
      operations++
      const inspect = (label: string, holder: unknown) => {
        for (const media of Object.values(content.parse(resolve(holder)).content ?? {})) {
          for (const at of openObjects(record.parse(media).schema, resolve)) {
            problems.push(`${operationId}: ${label} accepts undeclared fields at ${at}`)
          }
        }
      }
      if (requestBody !== undefined) inspect('request body', requestBody)
      for (const [status, response] of Object.entries(responses)) {
        if (status.startsWith('2')) inspect(`${status} response`, response)
      }
      const carried = [...shared, ...parameters].map(entry => parameter.parse(resolve(entry)))
        .filter(entry => (entry.in === 'path' || entry.in === 'query') && credentialName.test(entry.name))
      if (carried.length === 0) continue
      used.add(operationId)
      if (!capabilities.has(operationId)) {
        problems.push(`${operationId}: ${carried.map(entry => entry.name).join(', ')} is sent in the address ${path}`)
      }
    }
  }
  for (const id of capabilities) if (!used.has(id)) problems.push(`${id}: remove the unused address capability entry`)
  return { operations, problems }
}

if (import.meta.main) {
  const [, , input] = process.argv
  if (!input) throw new Error('Usage: http-contract.ts OPENAPI')
  const { operations, problems } = inspectHttpContract(JSON.parse(await readFile(input, 'utf8')))
  if (problems.length) throw new Error(['The packaged HTTP contract is not closed', ...problems].join('\n'))
  process.stdout.write(`Closed request and response fields verified for ${operations} packaged operations.\n`)
}
