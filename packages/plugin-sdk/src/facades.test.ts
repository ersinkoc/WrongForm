import { expect, expectTypeOf, test } from 'vitest'
import { defineServer } from './index.js'
import type { AiChunk, SubmissionQuery } from './index.js'

test('exposes tenant-scoped services to server entries', () => {
  const query: SubmissionQuery = {
    filter: { and: [{ field: 'values.amount', op: 'gte', value: 10 }, { field: 'meta.locale', op: 'eq', value: 'tr' }] },
    sort: [{ field: 'createdAt', dir: 'desc' }],
  }
  const setup = defineServer(ctx => {
    ctx.inboxActions.register({
      name: 'review', label: { en: 'Review' }, icon: 'check', permission: 'submissions:edit', scope: 'single',
      async run({ submissionIds }) {
        const [id] = submissionIds
        if (id === undefined) return {}
        const submission = await ctx.submissions.get(id)
        const form = await ctx.forms.get(submission.formId)
        const results = await ctx.submissions.list(form.id, { query })
        expectTypeOf(results.nextCursor).toEqualTypeOf<string | null>()
        const { schema } = await ctx.forms.getVersion(form.id, submission.formVersionId)
        expectTypeOf(schema.pages).toBeArray()
        const { jobId } = await ctx.documents.generate(id)
        expectTypeOf(jobId).toBeString()
        const { url } = await ctx.files.downloadUrl('fil_example')
        await ctx.notify.send({ to: { email: 'fixture@example.test' }, template: 'review', data: { url } })
        await ctx.submissions.addNote(id, 'Queued')
        for await (const chunk of ctx.ai.chat({ feature: 'submission.summarize', messages: [], stream: true })) {
          expectTypeOf(chunk).toEqualTypeOf<AiChunk>()
          if (chunk.type === 'text') expectTypeOf(chunk.delta).toBeString()
        }
        return { message: { en: 'Queued for review' } }
      },
    })
  })
  expect(typeof setup).toBe('function')
})
