# WrongForm for n8n

Use the WrongForm action node in self-hosted n8n to read form responses, update
their metadata, and queue PDF generation. The node uses the existing WrongForm
REST API and an organization API key.

## Install from this repository

Use Node.js 24 or newer. From the WrongForm repository root, build and pack the
package with `pnpm --filter n8n-nodes-wrongform build` and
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

## Run the container smoke test

Run `bash integrations/n8n-nodes-wrongform/test/smoke.sh` from the repository
root with Docker available. It installs the tarball in a disposable n8n
container and runs all five actions against a local REST fixture.
