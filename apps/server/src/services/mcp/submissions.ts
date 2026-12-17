import { WfError } from '@wrongform/kernel'
import type { McpSubmissionAggregateInput, McpSubmissionQueryInput, McpSubmissionUpdateInput, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { withFormReadScope, withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { submissionAggregateCatalog } from '../submissions/aggregate-catalog.js'
import { readSubmissionAggregate } from '../submissions/aggregate-compiler.js'
import { loadSubmissionDetail } from '../submissions/detail.js'
import { loadEditable, prepareSubmissionMetadataChanges } from '../submissions/edit.js'
import { createSubmissionListReader } from '../submissions/list.js'
import { submissionTag, writeSubmissionChanges } from '../submissions/metadata.js'
import { createSubmissionNoteWriter } from '../submissions/notes.js'
import { readProtectedQueryFields, readSubmissionPublication } from '../submissions/query-catalog.js'
import { partitionResponseValues } from '../submissions/sensitive.js'
import { mcpToolOutcome } from './form-authoring.js'

type Kernel = Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'isCurrentPlugin'>

export function createMcpSubmissions(kernel: Kernel, content?: Pick<TenantContentRouter, 'read'>) {
  const withScope = withFormReadScope(kernel, content)
  const list = createSubmissionListReader(kernel, undefined, content, 'mcp')

  return {
    querySubmissions({ formId, query, limit, cursor }: McpSubmissionQueryInput) {
      return mcpToolOutcome(async () => {
        const url = new URL('http://wrongform.invalid')
        url.searchParams.set('limit', String(limit ?? 25))
        if (cursor !== undefined) url.searchParams.set('cursor', cursor)
        for (const [name, value] of Object.entries(query ?? {})) {
          if (value !== undefined) url.searchParams.set(name, JSON.stringify(value))
        }
        const { items, fields, nextCursor } = await list(formId, new Request(url))
        return { items: items.map(({ id, formId, versionId, version, number, status, createdAt, updatedAt, assigneeId, tags,
          cells, truncatedColumns }) => ({ id, formId, versionId, version, number, status, createdAt, updatedAt,
          assigneeId, tags, cells, truncatedColumns })), fields, nextCursor }
      })
    },
    getSubmission(id: string) {
      return mcpToolOutcome(() => withScope(async (tx, scope, authority) => {
        const { row, schema } = await loadSubmissionDetail(tx, scope, authority, id, false)
        const { formId, versionId, version, number, status, createdAt, updatedAt, assigneeId, tags, values, revision } = row
        const protectedFields = await readProtectedQueryFields(tx, scope.tenantId, formId)
        const nodes = Object.fromEntries(Object.entries(schema.data.nodes).map(([id, node]) => [
          id, node.kind === 'field' && protectedFields.has(`values.${node.key}`) ? { ...node, sensitive: true } : node,
        ]))
        const plain = partitionResponseValues({ ...schema.data, nodes }, values).plain
        return { id, formId, versionId, version, number, status, createdAt: createdAt.toISOString(),
          updatedAt: updatedAt.toISOString(), assigneeId, tags, values: plain, revisionTag: submissionTag({ id, revision }) }
      }))
    },
    aggregateSubmissions({ formId, query }: McpSubmissionAggregateInput) {
      return mcpToolOutcome(() => withScope(async (tx, scope, authority) => {
        const { workspaceId, currentVersionId } = await loadForm(tx, scope, formId, 'submissions:read', false, authority)
        if (!currentVersionId) throw new WfError('conflict.form_unpublished', 'The form has no published version')
        const { tenantId, locale } = scope
        const installations = tx === authority ? undefined : await effectivePluginInstallations(authority, tenantId)
        const { schema, fields } = await readSubmissionPublication(tx, kernel, tenantId, formId, currentVersionId, installations)
        const protectedFields = await readProtectedQueryFields(tx, tenantId, formId, 'mcp')
        const catalog = new Map(submissionAggregateCatalog(schema, fields, locale))
        for (const field of protectedFields) catalog.delete(field)
        return readSubmissionAggregate(tx, { tenantId, formId, workspaceId, versionId: currentVersionId }, catalog, query)
      }))
    },
  }
}

export function createMcpSubmissionUpdater(kernel: Kernel, content?: Pick<TenantContentRouter, 'write'>) {
  const withScope = withFormScope(kernel, content)
  const writeNote = createSubmissionNoteWriter(kernel, content, 'mcp')
  return (input: McpSubmissionUpdateInput) => mcpToolOutcome(async () => {
    const { submissionId } = input
    if (input.action === 'note') return writeNote(submissionId, { text: input.text }, input.idempotencyKey)
    return withScope(async (tx, scope, authority) => {
      const editable = await loadEditable(tx, scope, submissionId, true, authority)
      const { current, formId } = editable
      if (input.revisionTag !== submissionTag(current)) throw new WfError('conflict.stale', 'The response has changed since it was read')
      const changes = await prepareSubmissionMetadataChanges(tx, authority, kernel, scope, editable, input.patch)
      const { revision, ...metadata } = changes.length ? await writeSubmissionChanges(tx, scope, formId, current, changes) : current
      return { ...metadata, revisionTag: submissionTag({ id: submissionId, revision }) }
    })
  })
}
