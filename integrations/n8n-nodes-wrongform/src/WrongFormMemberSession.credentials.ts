import type { ICredentialType, INodeProperties } from 'n8n-workflow'

export class WrongFormMemberSession implements ICredentialType {
  name = 'wrongFormMemberSession'
  displayName = 'WrongForm Member Session'
  properties: INodeProperties[] = [
    {
      displayName: 'Installation URL', name: 'baseUrl', type: 'string', required: true,
      default: '', placeholder: 'https://forms.example.com', description: 'The HTTPS origin where the member signed in',
    },
    {
      displayName: 'Organization ID', name: 'tenantId', type: 'string', required: true,
      default: '', description: 'The active organization in the member’s WrongForm session',
    },
    {
      displayName: 'Session Token', name: 'sessionToken', type: 'string', typeOptions: { password: true },
      required: true, default: '', description: 'The value of the __Host-wf_session cookie from the active member session',
    },
    {
      displayName: 'CSRF Token', name: 'csrfToken', type: 'string', typeOptions: { password: true },
      required: true, default: '', description: 'The value of the matching __Host-wf_csrf cookie',
    },
  ]
}
