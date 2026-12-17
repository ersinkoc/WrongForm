import type { ICredentialType, INodeProperties } from 'n8n-workflow'

export class WrongFormApi implements ICredentialType {
  name = 'wrongFormApi'
  displayName = 'WrongForm API'
  properties: INodeProperties[] = [
    {
      displayName: 'Installation URL', name: 'baseUrl', type: 'string', required: true,
      default: '', placeholder: 'https://forms.example.com', description: 'The origin of your WrongForm installation',
    },
    {
      displayName: 'Organization API Key', name: 'apiKey', type: 'string', typeOptions: { password: true },
      required: true, default: '', description: 'Create a key with the required scopes in your WrongForm organization settings',
    },
  ]
}
