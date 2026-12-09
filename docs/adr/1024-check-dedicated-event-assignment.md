# ADR 1024 — Check dedicated event assignment before processing

Status: Accepted

## Context

A dedicated worker can retain a live connection when an organization’s database assignment changes. A previously valid connection alone cannot authorize further event processing.

## Decision

Check the organization and expected database reference on the primary before claiming, handling or retrying dedicated events. Hold a shared lock on the primary assignment until the target transaction finishes. Resolve enabled plugin subscriptions from the primary.

## Consequences

An idle or outdated worker leaves the stored event and delivery untouched. The guarded operations retain their existing handling of an organization that is still assigned to the same database.
