# ADR 1080 — Analyze assigned response text

Status: Accepted

## Context

A published form can request automatic summaries and classification. Responses and their events follow the tenant assignment. Model policy and completed request receipts remain on primary.

## Decision

Queue automatic text analysis on the response's active assignment. Recheck placement, workspace, and enabled contributions before preparing the input, calling the model, and storing the result. Read the completed model receipt on primary. Write the insight, optional classification tag, and tag event together on the content database.

## Consequences

Retries still use the same insight identity. A prior assignment cannot publish an insight or tag. Existing configured fields, masking, and analysis revision rules remain in effect.
