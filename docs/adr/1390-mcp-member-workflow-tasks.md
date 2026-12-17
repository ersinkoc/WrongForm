# ADR 1390 — Keep member authentication for MCP workflow tasks

Status: Accepted

## Context

Phase 8 includes member task tools. A workflow decision belongs to an active member, and the MCP integration identifies its client with an organization API key.

## Decision

Expose `list_my_tasks` and `complete_task` when the request presents a live member session for the API key creator in the key's organization. Verify the session and its existing CSRF proof, and require the key's current `submissions:read` scope. Keep session, membership, publication, workspace, and task eligibility checks in the existing member paths.

List eligible tasks with workflow and response references. Accept a decision and optional comment through the existing task transaction. Completion uses the member ID for attribution. The MCP request audit records the API key separately.

## Consequences

The member identity used for approval remains authenticated by the existing session policy. API keys continue to work independently for the other MCP tools.
