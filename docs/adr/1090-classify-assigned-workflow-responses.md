# ADR 1090 — Classify assigned workflow responses

Status: Accepted

## Context

An assigned workflow can enter a classification step while its response and saved insights live on the content target.

## Decision

Queue classification from the target outbox. Read the bound response, current classification and publication on that target. Resolve the publisher, workspace permissions and provider state on the primary. Recheck assignment, token, response and publication before accepting a step result.

## Consequences

The existing response privacy path and allowed labels apply. A known current label can be reused. Duplicate jobs and stale assignments cannot insert another workflow input.
