# WrongForm for n8n

Use WrongForm in self-hosted n8n to start workflows from signed events, read
responses, update metadata, and queue PDF generation. The nodes use the existing
WrongForm REST API and an organization API key.

## Install from this repository

Use Node.js 24 or newer. From the WrongForm repository root, build and pack the
package with `pnpm exec turbo run build --filter=n8n-nodes-wrongform` and
`pnpm --filter n8n-nodes-wrongform pack --pack-destination /tmp`. In your n8n
installation's community-node directory, typically `~/.n8n/nodes`, install the
resulting tarball with `npm install /path/to/n8n-nodes-wrongform-0.1.0.tgz` and
restart n8n. For Docker, mount or copy the tarball into the container first.

## Connect an organization

Create an API key in WrongForm's organization settings. Add a **WrongForm API**
credential in n8n and enter the installation origin, such as
`https://forms.example.com`, and the key. Loopback HTTP is supported for local
tests. The credential determines which organization the node uses.

| Operation | Input | Result | API key scopes |
| --- | --- | --- | --- |
| List Responses | Form ID and optional filter, saved view, cursor or limit | One response page with `items` and `nextCursor` | `submissions:read` |
| Get Response | Response ID | Response details and `revisionTag` | `submissions:read` |
| Update Response Metadata | Response ID, `revisionTag`, and metadata JSON | Updated metadata and a new `revisionTag` if changed | `submissions:edit` |
| Generate PDF | Response ID and optional template ID or idempotency key | The queued PDF job ID and status | `submissions:read`, `documents:read`, `documents:generate` |
| Get PDF Job Status | PDF job ID | Job ID and current status | `submissions:read`, `documents:read` |

For a metadata update, use the revision tag from **Get Response** and supply an
object such as `{"status":"approved","tags":["reviewed"]}`. If the server
returns a stale revision error, read the current response and review it before
retrying. To retry the same PDF request, provide a stable idempotency key.
The PDF job can be checked later using the same API key.

Each input item produces one output item. A list operation returns the whole
page. Use n8n's Split Out node on `items` to process responses individually.

## Start a workflow from a WrongForm event

1. Add **WrongForm Trigger** in n8n and copy its HTTPS **Production URL**.
2. In your WrongForm organization's webhook settings, add an endpoint using
   that URL. Choose the events and forms to send, then copy its **Webhook ID**
   and signing secret before closing the signing-key panel.
3. Attach a **WrongForm API** credential whose key has `webhooks:manage` and
   add a **WrongForm Webhook** credential with the ID and signing secret.
4. Publish the workflow in n8n, then activate the endpoint in WrongForm.
   When decommissioning the workflow, pause delivery in WrongForm first.

The trigger returns the authenticated event object. For a response event,
connect the **Get Response** action and use `{{$json.subject.id}}` as the
response ID. WrongForm may retry delivery. Use the event's `id` as a
deduplication key when downstream actions must run only once.

## Run the container smoke test

Run `bash integrations/n8n-nodes-wrongform/test/smoke.sh` from the repository
root with Docker available. It installs the tarball in a disposable n8n
container, runs all five actions against a local REST fixture, and verifies a
signed webhook reaches a downstream node.
