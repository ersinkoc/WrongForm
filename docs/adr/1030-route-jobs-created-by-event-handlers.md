# ADR 1030 — Route jobs created by event handlers

Status: Accepted

## Context

Several core event handlers translate stored events into workflow, document, export, and privacy jobs. A handler can run against either the primary database or an assigned database.

## Decision

Pass the owning database’s job queue to the event processor. Core handlers use that queue when it is present and retain their supplied default for direct use. Keep the existing job identity and retry options.

## Consequences

Jobs created by a dedicated event are visible to the workers for the same database. The shared worker continues to use the primary queue.
