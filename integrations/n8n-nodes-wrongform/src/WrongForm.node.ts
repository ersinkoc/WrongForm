import type {
  IDataObject, IExecuteFunctions, IHttpRequestOptions, INodeExecutionData, INodeProperties, INodeType,
  INodeTypeDescription,
} from 'n8n-workflow'

import { connection, object, optionalRevisionTag, request, requestOptions, wrongFormCredential } from './api.js'

const idPattern = {
  formId: /^frm_[0-9A-HJKMNP-TV-Z]{26}$/u,
  submissionId: /^sub_[0-9A-HJKMNP-TV-Z]{1,26}$/u,
  jobId: /^doc_[0-9A-HJKMNP-TV-Z]{26}$/u,
} as const

const shownFor = (...operation: string[]) => ({ show: { operation } })
const textField = (displayName: string, name: string, ...operations: string[]): INodeProperties => ({
  displayName, name, type: 'string', default: '', required: true, displayOptions: shownFor(...operations),
})

const properties: INodeProperties[] = [
  {
    displayName: 'Operation', name: 'operation', type: 'options', default: 'listSubmissions', noDataExpression: true,
    options: [
      { name: 'Generate PDF', value: 'generateDocument', action: 'Queue a response PDF' },
      { name: 'Get PDF Job Status', value: 'getDocumentJob', action: 'Get a PDF job status' },
      { name: 'Get Response', value: 'getSubmission', action: 'Get a response' },
      { name: 'List Responses', value: 'listSubmissions', action: 'List responses for a form' },
      { name: 'Update Response Metadata', value: 'updateSubmission', action: 'Update response metadata' },
    ],
  },
  textField('Form ID', 'formId', 'listSubmissions'),
  textField('Response ID', 'submissionId', 'getSubmission', 'updateSubmission', 'generateDocument'),
  textField('PDF Job ID', 'jobId', 'getDocumentJob'),
  {
    ...textField('Revision Tag', 'revisionTag', 'updateSubmission'),
    description: 'Use the revisionTag from Get Response to avoid overwriting newer changes',
  },
  {
    displayName: 'Response Metadata', name: 'metadata', type: 'json', default: '{}', required: true,
    displayOptions: shownFor('updateSubmission'),
    description: 'Provide status, tags, or assigneeId. Use null to clear the assignee or an empty array to clear tags.',
  },
  {
    displayName: 'Query Options', name: 'query', type: 'collection', default: {}, placeholder: 'Add Option',
    displayOptions: shownFor('listSubmissions'),
    options: [
      { displayName: 'Cursor', name: 'cursor', type: 'string', default: '', description: 'The nextCursor from a previous page' },
      { displayName: 'Filter', name: 'filter', type: 'json', default: '', description: 'A WrongForm response filter in JSON format' },
      { displayName: 'Limit', name: 'limit', type: 'number', default: 25, typeOptions: { minValue: 1, maxValue: 200 } },
      { displayName: 'Saved View ID', name: 'view', type: 'string', default: '' },
    ],
  },
  {
    displayName: 'PDF Options', name: 'documentOptions', type: 'collection', default: {}, placeholder: 'Add Option',
    displayOptions: shownFor('generateDocument'),
    options: [
      { displayName: 'Idempotency Key', name: 'idempotencyKey', type: 'string', default: '', description: 'Reuse the same key when retrying the same PDF request' },
      { displayName: 'Template ID', name: 'templateId', type: 'string', default: '', description: 'Leave empty to use the form’s default template' },
    ],
  },
]

function identifier(value: unknown, field: keyof typeof idPattern, label: string) {
  if (typeof value !== 'string' || !idPattern[field].test(value)) throw new Error('Enter a valid ' + label)
  return value
}

function metadata(value: unknown): IDataObject {
  let parsed: unknown = value
  const message = 'Response Metadata must be a JSON object with status, tags, or assigneeId'
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      throw new Error(message)
    }
  }
  if (!object(parsed)) throw new Error(message)
  const keys = Object.keys(parsed)
  if (!keys.length || keys.some(key => !['status', 'tags', 'assigneeId'].includes(key))) throw new Error(message)
  return parsed
}

function actions(context: IExecuteFunctions, item: number, origin: string, apiKey: string): IHttpRequestOptions {
  const parameter = (name: string): unknown => context.getNodeParameter(name, item)
  const base = requestOptions(apiKey)
  const { headers } = base
  switch (parameter('operation')) {
    case 'listSubmissions': {
      const form = identifier(parameter('formId'), 'formId', 'Form ID')
      const options = parameter('query')
      const qs: IDataObject = {}
      if (object(options)) {
        const { filter, cursor, limit, view } = options
        if (typeof filter === 'string' && filter) qs.filter = filter
        else if (object(filter)) qs.filter = JSON.stringify(filter)
        if (typeof cursor === 'string' && cursor) qs.cursor = cursor
        if (typeof limit === 'number') qs.limit = limit
        if (typeof view === 'string' && view) qs.view = view
      }
      return { ...base, method: 'GET', url: origin + '/api/v1/forms/' + form + '/submissions', qs }
    }
    case 'getSubmission': {
      const response = identifier(parameter('submissionId'), 'submissionId', 'Response ID')
      return { ...base, method: 'GET', url: origin + '/api/v1/submissions/' + response }
    }
    case 'updateSubmission': {
      const response = identifier(parameter('submissionId'), 'submissionId', 'Response ID')
      const tag = optionalRevisionTag(parameter('revisionTag'))
      if (!tag) throw new Error('Use the Revision Tag returned by Get Response')
      headers['If-Match'] = tag
      return { ...base, method: 'PATCH', url: origin + '/api/v1/submissions/' + response, body: metadata(parameter('metadata')) }
    }
    case 'generateDocument': {
      const response = identifier(parameter('submissionId'), 'submissionId', 'Response ID')
      const options = parameter('documentOptions')
      const body: IDataObject = {}
      if (object(options)) {
        if (typeof options.templateId === 'string' && options.templateId) body.templateId = options.templateId
        if (typeof options.idempotencyKey === 'string' && options.idempotencyKey) {
          if (!/^[!-~]{1,128}$/u.test(options.idempotencyKey)) throw new Error('Enter a valid Idempotency Key')
          headers['Idempotency-Key'] = options.idempotencyKey
        }
      }
      // n8n drops an empty object passed as body. The REST endpoint expects JSON even without a template.
      headers['Content-Type'] = 'application/json'
      return { ...base, method: 'POST', url: origin + '/api/v1/submissions/' + response + '/documents', body: JSON.stringify(body) }
    }
    case 'getDocumentJob': {
      const job = identifier(parameter('jobId'), 'jobId', 'PDF Job ID')
      return { ...base, method: 'GET', url: origin + '/api/v1/document-jobs/' + job }
    }
    default:
      throw new Error('Choose a supported WrongForm operation')
  }
}

export class WrongForm implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'WrongForm', name: 'wrongForm', group: ['transform'], version: 1, subtitle: '={{$parameter.operation}}',
    description: 'Read WrongForm responses, update metadata, and generate PDFs', defaults: { name: 'WrongForm' },
    inputs: ['main'], outputs: ['main'], credentials: [{ name: wrongFormCredential, required: true }], properties,
  }

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const { origin, apiKey } = await connection(this)
    const result: INodeExecutionData[] = []
    for (const [item] of this.getInputData().entries()) {
      try {
        result.push({ json: await request(this, actions(this, item, origin, apiKey)), pairedItem: { item } })
      } catch (error) {
        if (!this.continueOnFail()) throw error
        result.push({ json: { error: error instanceof Error ? error.message : 'WrongForm operation failed' }, pairedItem: { item } })
      }
    }
    return [result]
  }
}
