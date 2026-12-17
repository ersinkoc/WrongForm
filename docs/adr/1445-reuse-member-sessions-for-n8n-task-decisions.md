# ADR 1445 — Reuse member sessions for n8n task decisions

Durum: Kabul edildi

## Context

A workflow task decision belongs to an assigned organization member.
The existing REST endpoint already validates a live session, CSRF, organization,
assignment, allowed decisions, and the response revision for editable values.

## Decision

Add a separate n8n action that uses an existing member session in an encrypted
credential and sends the decision directly to the member REST route.
Require the exact HTTPS installation origin and expected organization ID,
and disable redirects. Forward only the canonical session and CSRF cookies,
the matching CSRF header, and the selected organization. Leave session
issuance, MFA, expiration, and revocation to WrongForm.

Return the task ID and completion status once the REST endpoint accepts the
decision. The request proof stays in the n8n credential.
Track the n8n package through its own REST, webhook, and member-task subtasks.
Track Slack, Teams, and Sheets acceptance under P8-T10.

## Consequences

The action acts as the member who signed in. When that member session expires
or is revoked, the member must sign in again before the action can run.
