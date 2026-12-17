# ADR 1385 — Create and publish forms through MCP

Status: Accepted

## Context

MCP clients need to select a workspace, create a draft from a schema or description and explicitly publish a reviewed revision. REST already implements tenant placement, quota, generation approval and publication validation.

## Decision

Expose workspace choices under `forms:create`. The client supplies a workspace and idempotency key to `create_form`, then chooses an imported schema or a description. Description generation also requires `ai:use` and uses the configured Builder AI loop. Creation rechecks authority and commits through the same writer as REST.

Require `forms:publish`, an expected draft revision and an idempotency key for `publish_form`. Use the same publication transaction, hooks and validation as REST. Creation and publication return identifiers and revision metadata. Record the original input fingerprint for retries, including description-based creation.

## Consequences

Creation leaves a draft. Replaying a successful call returns its original record identifiers. Failed and stale calls retain the existing form state. MCP mutation results and audit entries omit the submitted schema, prompt and generated field data.
