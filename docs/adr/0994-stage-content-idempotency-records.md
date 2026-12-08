# ADR 0994 — Stage content idempotency records with their resources

Status: Accepted

## Context

The tenant idempotency ledger records retry outcomes for both content and installation management. Retrying a content request after a database move must find the original result. Identity-management requests and their stored responses belong to the primary database.

## Decision

Keep the existing tenant ledger schema. Define the content operations separately from primary management operations. Stage and verify the content ledger rows with the same tenant scope as their resources. Keep each retry record in the same transaction and database as the operation it protects.

## Consequences

Previously accepted form, submission and workflow requests remain retryable after a move. Account, invitation, API key and federation operations continue to use the primary ledger. Retained rows keep their original expiry values.
