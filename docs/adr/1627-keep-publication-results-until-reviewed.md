# ADR 1627 — Keep publication results until reviewed

Status: Accepted

## Context

A user can close the editor's publication dialog while the request is
running. When the request finishes in the background, opening the dialog
currently discards the outcome and presents the publication form again.

## Decision

If the dialog closes during a publication request, show that attempt's
result when it opens again. Focus the successful version announcement and
show the existing share link when the account has permission. The next
opening after dismissal starts a fresh attempt. An interrupted request
continues to use its original idempotency key and input.
