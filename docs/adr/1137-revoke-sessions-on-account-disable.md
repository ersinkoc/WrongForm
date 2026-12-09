# ADR 1137 — Revoke sessions when an account is disabled

Status: Accepted

## Context

Session verification checks the account's status at request time. A session held before disablement can otherwise become usable again when the account is reactivated.

## Decision

Revoke every outstanding management session when a global account changes to a non-active status. Keep session records and past revocation times. Apply the same rule to already disabled accounts at upgrade. The database enforces revocation in the account update transaction. Session issuance takes a conflicting account lock and checks the account status before creating a session.

## Consequences

Reactivation requires a fresh sign-in on each device. A rollback of the status change also rolls back its revocations. Organization membership and provider policy retain their existing scope.
