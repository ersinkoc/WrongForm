# ADR 1106 — Route assigned workflow notification steps

Status: Accepted

## Context

A notification step runs beside its response. Member permissions and channel preferences are stored on the primary database.

## Decision

Resolve recipients against the primary, using the assigned database for response and dataset lookups. The assigned transaction records the step result and its delivery requests together. A worker materializes each opted-in inbox notice from the request after rechecking the response, workspace, and recipient. Email uses the existing member email request.

## Consequences

The step returns success once delivery has been accepted. Requests carry the workflow run and opaque member IDs. Delivery retries reuse the event identity and keep a single inbox entry per recipient. Shared placement retains its existing atomic inbox write.
