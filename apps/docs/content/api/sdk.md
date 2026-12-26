# Use the WrongForm TypeScript SDK

`@wrongform/sdk` is not on npm yet. You can use it in packages inside the WrongForm workspace. In another project, [generate types from the OpenAPI document](./openapi.md) and call the HTTP API directly.

Create an organization API key and store it in the server environment as `WRONGFORM_API_KEY`. The example lists forms, reads new responses, and updates a response status. Grant the key `forms:read`, `submissions:read`, and `submissions:edit` for the relevant workspace.

```ts
import { createWrongformClient, paginate } from '@wrongform/sdk'

const apiKey = process.env.WRONGFORM_API_KEY
if (!apiKey) throw new Error('Missing WrongForm API key')

const client = createWrongformClient({ baseUrl: 'https://forms.example.com', apiKey })
for await (const form of paginate(cursor => client.forms(cursor))) {
  process.stdout.write(`${form.id} ${form.title}\n`)
}

const formId = 'frm_<form-id>'
const newResponses = await client.submissions(formId, {
  filter: { field: 'status', op: 'eq', value: 'new' },
  limit: 20,
})
process.stdout.write(`${newResponses.items.length} responses\n`)

const submissionId = 'sub_<response-id>'
await client.updateSubmissions({
  formId,
  ids: [submissionId],
  action: 'setStatus',
  params: { status: 'in_review' },
})
```

`WrongformApiError` exposes the HTTP status, WrongForm error code, and request ID when available. `paginate` starts at the first page and follows the server cursors. Break out of the loop as soon as you have the records you need.

You can generate TypeScript declarations for the exact HTTP contract of your installation. [OpenAPI guide](./openapi.md)

## Delete a saved view or hide a response

Load the current record with `savedView` or `submissionRevision` before showing the confirmation prompt in your application. Pass the ETag returned for that record when the user confirms. If WrongForm returns `409 conflict.stale`, reload the record and ask for confirmation again.

```ts
import type { WrongformClient } from '@wrongform/sdk'

async function deleteConfirmedView(client: WrongformClient, formId: string, viewId: string, etag: string) {
  await client.deleteSavedView(formId, viewId, etag)
}

async function hideConfirmedResponse(client: WrongformClient, submissionId: string, etag: string) {
  await client.hideSubmission(submissionId, etag)
}
```

Only the owner can delete a personal view. Deleting a shared view requires `submissions:read` and `submissions:edit` in the form workspace. Reading and hiding a response requires `submissions:read` and `submissions:delete`. Deleting a view permanently removes the view. Hiding a response retains its answers, attachments, and history.
