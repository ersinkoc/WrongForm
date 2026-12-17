import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from 'n8n-workflow'
import { installationOrigin, jsonRequestOptions, object, optionalRevisionTag, send } from './api.js'

const credential = 'wrongFormMemberSession'
const decisions = [
  { name: 'Approve', value: 'approved' },
  { name: 'Mark as Done', value: 'done' },
  { name: 'Reject', value: 'rejected' },
  { name: 'Request Changes', value: 'changes_requested' },
  { name: 'Resubmit', value: 'resubmitted' },
]
const tokenPattern = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u

async function memberConnection(context: IExecuteFunctions) {
  const { baseUrl, tenantId, sessionToken, csrfToken } = await context.getCredentials(credential)
  const origin = installationOrigin(baseUrl, false)
  if (typeof tenantId !== 'string' || !/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/u.test(tenantId)) throw new Error('Enter a valid Organization ID')
  if (typeof sessionToken !== 'string' || !tokenPattern.test(sessionToken) ||
      typeof csrfToken !== 'string' || !tokenPattern.test(csrfToken)) {
    throw new Error('Enter the session and CSRF tokens from the same signed-in member session')
  }
  return {
    origin, headers: {
      Cookie: '__Host-wf_session=' + sessionToken + '; __Host-wf_csrf=' + csrfToken,
      'X-WF-CSRF': csrfToken, 'X-WF-Tenant': tenantId,
    },
  }
}

function responseValues(raw: unknown): IDataObject {
  let values = raw
  const error = 'Response Values must be a JSON object'
  if (typeof values === 'string') {
    try {
      values = JSON.parse(values)
    } catch {
      throw new Error(error)
    }
  }
  if (!object(values)) throw new Error(error)
  return values
}

async function complete(context: IExecuteFunctions, item: number, member: Awaited<ReturnType<typeof memberConnection>>) {
  const taskId = context.getNodeParameter('taskId', item)
  if (typeof taskId !== 'string' || !/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u.test(taskId)) throw new Error('Enter a valid Task ID')
  const decision = context.getNodeParameter('decision', item)
  if (typeof decision !== 'string' || !decisions.some(option => option.value === decision)) throw new Error('Choose a supported task decision')
  const options = context.getNodeParameter('options', item, {})
  const body: IDataObject = { decision }
  const request = jsonRequestOptions(member.headers)
  if (object(options)) {
    if (typeof options.comment === 'string' && options.comment.trim()) body.comment = options.comment.trim()
    if (options.values !== undefined) {
      const values = responseValues(options.values)
      if (Object.keys(values).length) {
        const tag = optionalRevisionTag(options.revisionTag)
        if (!tag) throw new Error('Use the Revision Tag from Get Response when submitting edited values')
        request.headers['If-Match'] = tag
        body.values = values
      }
    }
  }
  const result = await send(context, { ...request, method: 'POST', url: member.origin + '/api/v1/tasks/' + taskId + '/complete', body })
  if (result.statusCode !== 204) throw new Error('WrongForm returned an invalid task completion response')
  return { taskId, status: 'completed' }
}

export class WrongFormTask implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'WrongForm Task', name: 'wrongFormTask', group: ['transform'], version: 1,
    description: 'Complete an assigned WrongForm task using a member session', defaults: { name: 'Complete WrongForm Task' },
    inputs: ['main'], outputs: ['main'], credentials: [{ name: credential, required: true }],
    properties: [
      { displayName: 'Task ID', name: 'taskId', type: 'string', default: '', required: true },
      { displayName: 'Decision', name: 'decision', type: 'options', default: 'approved', options: decisions },
      {
        displayName: 'Options', name: 'options', type: 'collection', default: {}, placeholder: 'Add Option',
        options: [
          { displayName: 'Comment', name: 'comment', type: 'string', default: '' },
          {
            displayName: 'Response Values', name: 'values', type: 'json', default: '{}',
            description: 'Changed values for fields the task allows this member to edit',
          },
          {
            displayName: 'Revision Tag', name: 'revisionTag', type: 'string', default: '',
            description: 'Required when sending changed values. Use the revisionTag from Get Response.',
          },
        ],
      },
    ],
  }

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const member = await memberConnection(this)
    const result: INodeExecutionData[] = []
    for (const [item] of this.getInputData().entries()) {
      try {
        result.push({ json: await complete(this, item, member), pairedItem: { item } })
      } catch (error) {
        if (!this.continueOnFail()) throw error
        result.push({ json: { error: error instanceof Error ? error.message : 'WrongForm operation failed' }, pairedItem: { item } })
      }
    }
    return [result]
  }
}
