import type { ICredentialType, INodeProperties } from 'n8n-workflow'

export class WrongFormWebhook implements ICredentialType {
  name = 'wrongFormWebhook'
  displayName = 'WrongForm Webhook'
  properties: INodeProperties[] = [
    {
      displayName: 'Webhook ID', name: 'webhookId', type: 'string', default: '', required: true,
      description: 'The ID of the webhook registered for this workflow in WrongForm',
    },
    {
      displayName: 'Signing Secret', name: 'signingSecret', type: 'string', typeOptions: { password: true }, default: '',
      required: true, description: 'The signing secret shown by WrongForm when the webhook is created',
    },
  ]
}
