import { formValuesSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, OutboxTransaction, WrongformKernel } from '@wrongform/kernel'
import { requireFormPermission } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { correctionFields } from '../submissions/corrections.js'
import { loadEditable } from '../submissions/edit.js'
import { readManagedSubmissionEditScope, validateSubmissionEdit } from '../submissions/edit-scope.js'
import type { EditScope } from '../submissions/edit-scope.js'
import { submissionTag, writeSubmissionChanges } from '../submissions/metadata.js'
import type { SubmissionValueEdit } from '../submissions/metadata.js'
import type { createProtectedResponseValues } from '../submissions/protected-values.js'
import { createSubmissionValueValidation } from '../submissions/submission-validation.js'
import { checkRevision } from '../tenancy/record-revision.js'
import { readWorkflowResponse } from './environment.js'
import type { WorkflowResponse } from './environment.js'

interface PreparedEdit {
  readonly record: EditScope
  readonly actor: FormScope['actor']
  readonly allowed: ReadonlySet<string>
}

function checkFields(keys: readonly string[], allowed: ReadonlySet<string>) {
  if (keys.some(key => !allowed.has(key))) {
    throw new WfError('validation.workflow_task_fields', 'The task does not allow changes to these response fields')
  }
}

export function createWorkflowResponseEdits(kernel: Pick<WrongformKernel, 'requests' | 'registries' | 'hooks' | 'isCurrentPlugin'>,
  database?: Pick<DatabasePools, 'withTenant'>, protection?: ReturnType<typeof createProtectedResponseValues>) {
  const validate = createSubmissionValueValidation(kernel, database)
  const access = protection ? { reader: protection } : {}
  return {
    async prepare(tx: OutboxTransaction, scope: FormScope, response: WorkflowResponse, configured: readonly string[],
      keys: readonly string[], request: Request): Promise<PreparedEdit> {
      requireFormPermission(scope, 'submissions:edit', response.workspaceId)
      const { current } = await loadEditable(tx, scope, response.id, false)
      checkRevision(request, submissionTag(current))
      const record = await readManagedSubmissionEditScope(tx, scope, response, kernel, access)
      const available = correctionFields(record)
      const allowed = new Set(configured.filter(key => available.has(key)))
      checkFields(keys, allowed)
      return { record, actor: scope.actor, allowed }
    },
    async validate({ record, actor, allowed }: PreparedEdit, values: Readonly<Record<string, unknown>>, signal: AbortSignal) {
      const edit = await validateSubmissionEdit(validate, record, values, actor, signal)
      if (edit) checkFields(edit.changes.map(change => change.key), allowed)
      return edit
    },
    async apply(tx: OutboxTransaction, scope: FormScope, response: WorkflowResponse, prepared: PreparedEdit,
      edit: SubmissionValueEdit | undefined, request: Request): Promise<WorkflowResponse> {
      const { current } = await loadEditable(tx, scope, response.id, true)
      checkRevision(request, submissionTag(current))
      const latest = await readManagedSubmissionEditScope(tx, scope, response, kernel, { ...access, audit: false })
      if (latest.stamp !== prepared.record.stamp) throw new WfError('conflict.stale', 'The response context has changed')
      if (!edit) return response
      const preparedEdit = latest.protectedStorage && protection ? { ...edit, storage: await protection.seal(tx, { tenantId: scope.tenantId, submissionId: response.id },
        latest.respondent.form.schema, formValuesSchema.parse(edit.values)) } : edit
      await writeSubmissionChanges(tx, scope, response.formId, current, [], preparedEdit)
      const updated = await readWorkflowResponse(tx, scope.tenantId, response.id)
      if (!updated) throw new WfError('submissions.not_found', 'The response was not found')
      return updated
    },
  }
}
