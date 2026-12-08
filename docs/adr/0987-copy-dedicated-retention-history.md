# ADR 0987 — Copy tenant retention history to a dedicated database

Status: Accepted

## Context

A released legal hold remains historical evidence after its original form or response has been deleted. Inserting a new hold normally requires the original record. Retention runs also record progress after a response or its files have been removed.

## Decision

`copy-retention --offline` copies legal holds and retention run records in one transaction on the reserved target. A released hold can be restored by the platform role during the copy only when the target owner matches the suspended staging organization. Open holds must still point to a subject in that organization.

## Consequences

Historical hold data and retention cursors remain available after staging. Ordinary application inserts validate the subject. Staging neither runs retention work nor deletes data.
