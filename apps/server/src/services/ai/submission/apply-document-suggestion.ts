import { WfError } from '@wrongform/kernel'
import type { Actor } from '@wrongform/kernel'
import { canonicalJsonHash } from '../../canonical-json.js'
import { validateSubmissionEdit } from '../../submissions/edit-scope.js'
import type { EditScope } from '../../submissions/edit-scope.js'
import type { createSubmissionValueValidation } from '../../submissions/submission-validation.js'

type Values = Readonly<Record<string, string | number | boolean>>

export async function prepareDocumentSuggestion(validate: ReturnType<typeof createSubmissionValueValidation>,
  scope: EditScope, suggested: Values, actor: Actor, signal: AbortSignal) {
  const locked = new Set(scope.respondent.session.lockedKeys)
  const eligible = Object.entries(suggested).filter(([key]) => !locked.has(key) &&
    (scope.originalValues[key] === null || scope.originalValues[key] === undefined || scope.originalValues[key] === ''))
  if (!eligible.length) return
  try {
    const edit = await validateSubmissionEdit(validate, scope, Object.fromEntries(eligible), actor, signal)
    if (!edit) return
    const accepted = eligible.filter(([key, value]) => Object.is(edit.values[key], value))
    if (accepted.length === 0) return
    const expected = { ...scope.originalValues, ...Object.fromEntries(accepted) }
    if (canonicalJsonHash(expected) === canonicalJsonHash(edit.values)) return { edit, stamp: scope.stamp }
  } catch (error) {
    signal.throwIfAborted()
    if (!(error instanceof WfError && (error.code === 'validation.failed' || error.code === 'validation.submission_file'))) throw error
  }
}
