# ADR 1073 — Notify requesters when assigned exports complete

Status: Accepted

## Context

An export can complete on an assigned database. The result and form belong to its content database. The account address and mail configuration are managed on primary.

## Decision

Consume completion on the assigned queue. Find the live export and form there. Resolve the current requester, workspace, organization branding, installation URL, and mail configuration on primary. Send only the existing inbox link through the configured notification channel.

## Consequences

Assigned exports produce the same ready message as shared exports. Expired output, a disabled account, or a revoked form permission suppresses email. A repeated event keeps one delivery claim.
