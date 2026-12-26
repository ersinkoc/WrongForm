# Connect AI assistants with MCP

WrongForm can act as a Model Context Protocol (MCP) server. An assistant that you connect can work with forms and responses within the scopes of its API key.

## Connect a client

Enable **MCP integration** under the organization's **Settings → Plugins**. Create a tenant API key with the `forms:read` scope and configure the MCP client's Streamable HTTP URL as `https://<your-installation>/api/v1/plugins/mcp/mcp`. Set `Authorization: Bearer <tenant-api-key>` through the client's secret configuration. Use `list_forms` to read form metadata in pages. The organization audit log records each authenticated request as `mcp.request` with the tool name and the form, response, task or workspace ID it addresses. It does not record other text sent by the client. [Transport decision](../adr/1383-mcp-transport.md)

## Read and edit forms

Use `get_form` with a form ID to read its draft. Include a version number to read the matching publication. Clients can discover current drafts and publications as resources, and open historical publications through the version URI template. Sensitive form definitions are excluded from both the description and schema snapshot. [Form resource decision](../adr/1384-mcp-form-resources.md)

With the `forms:create` scope, use `list_form_workspaces` to choose a destination and `create_form` to save a draft from a schema. A description requires `ai:use` and an organization Builder AI provider. A key with `forms:publish` can publish the reviewed draft revision through `publish_form`. Reuse the same idempotency key and input when retrying a create or publish call. [Authoring decision](../adr/1385-mcp-form-creation-and-publication.md)

With the `forms:edit` scope, call `propose_form_changes` with the saved draft revision and the proposed operations. Review the returned diff, then call `apply_form_changes` with the same operations and label, the returned confirmation, and an idempotency key. A confirmation lasts 30 minutes. Create another preview if the draft changes. [Edit confirmation decision](../adr/1386-confirm-mcp-form-edits.md)

## Work with responses and tasks

With the `submissions:read` scope, use `query_submissions` to filter, sort, and page through responses, `get_submission` to read visible answers, and `aggregate_submissions` for counts and other measures. These tools omit respondent identity and protected answers. Aggregates suppress small groups.

Use `update_submission` with `submissions:edit` to change the status, tags, or assignee. Set `action` to `metadata` and include the revision tag from `get_submission`. To add a team note, use `action: "note"`, include an idempotency key, and grant the API key `submissions:comment` as well.

Use `generate_document` with `submissions:read`, `documents:read`, and `documents:generate` to queue a private PDF. Pass a submission ID, an idempotency key, and an optional template ID. Check the returned job ID at `GET /api/v1/document-jobs/<id>` using the same API key. [Document generation decision](../adr/1389-mcp-response-pdf-jobs.md)

Use `export_submissions` with `submissions:read` and `submissions:export` to queue a private export of every response to a form. Pass the form ID, a format and an idempotency key. Check the job at `GET /api/v1/exports/<id>` and download the file from `/content` below that address with the same API key. The file leaves out fields marked as sensitive. [Export decision](../adr/1675-name-mcp-calls-and-queue-exports.md)

Use `list_my_tasks` and `complete_task` with an API key that has `submissions:read` and an active session belonging to its creator in the same organization. A client using the member session must include its session cookies and CSRF header. A task decision is recorded under the member identity.
