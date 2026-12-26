import { can, WfError } from '@wrongform/kernel'
import type { TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formMetadataSchema } from '../../api/schemas/forms.js'
import { createAiGenerationDraft } from '../ai/builder-generation.js'
import { linkDigitizedForm, readDigitizeProposalForCreation } from '../ai/digitize/jobs.js'
import { initializeAiDraft } from '../drafts/draft-service.js'
import { replayCreation } from '../tenancy/creation-requests.js'
import { withFormScope } from './form-access.js'
import { insertForm, insertNamedDraft, loadForm } from './form-records.js'
import type { FormCreation } from './form-records.js'
import { prepareFormWorkspace } from './form-workspace.js'

type CreationKernel = Pick<WrongformKernel, 'requests' | 'events' | 'hooks' | 'registries' | 'enabledTenantPlugins'>

export function createFormWriter(kernel: CreationKernel, router?: Pick<TenantContentRouter, 'write'>) {
  const write = withFormScope(kernel, router)
  return (input: FormCreation, key: string | null, identity?: readonly (string | null)[]) => write(async (tx, scope, authority) => {
    await prepareFormWorkspace(tx, authority, scope, 'forms:create', input.workspaceId)
    const from = input.from
    if (from && ('aiProposal' in from || 'digitizeJobId' in from) && !can(scope.permissions, 'ai:use')) {
      throw new WfError('auth.forbidden', 'AI permission is required in this organization')
    }
    return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.create' },
      key, identity ?? [input.title, input.workspaceId, JSON.stringify(input.from ?? null)], formMetadataSchema, async () => {
        let created
        if (from && ('aiProposal' in from || 'digitizeJobId' in from)) {
          const job = 'digitizeJobId' in from ? await readDigitizeProposalForCreation(tx, scope, input.workspaceId, from.digitizeJobId, authority) : undefined
          if (job?.appliedFormId) {
            const existing = await loadForm(tx, scope, job.appliedFormId, 'forms:create', false, authority)
            if (existing.workspaceId !== input.workspaceId) throw new WfError('conflict.stale', 'The digitized form workspace has changed')
            return existing
          }
          const proposal = 'aiProposal' in from ? from.aiProposal : job?.proposal
          if (!proposal) throw new WfError('ai.not_found', 'The digitization proposal was not found')
          const { base, transaction } = proposal
          const schema = createAiGenerationDraft(base.locale, base.mode, base.pageId)
          const form = await insertNamedDraft(tx, scope, input, schema, authority)
          await initializeAiDraft(kernel, tx, scope, form.id, { schema, rev: 0, workspaceId: form.workspaceId, title: form.title }, transaction, authority)
          if ('digitizeJobId' in from) await linkDigitizedForm(tx, scope, { id: from.digitizeJobId, formId: form.id })
          created = await loadForm(tx, scope, form.id, 'forms:create', false, authority)
        } else created = await insertForm(tx, scope, input, from, authority)
        await tx.emit('form.created', { title: created.title, workspaceId: created.workspaceId }, { subject: { type: 'form', id: created.id } })
        return created
      })
  })
}
