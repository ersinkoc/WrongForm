# ADR 1223 — Stream management documents with live authorization

Status: Accepted

## Context

Management PDF and batch downloads place a short-lived signature in the request address. The existing grant and download handlers both verify current resource access.

## Decision

Provide GET and HEAD content routes with the same current workspace checks. Preserve document revocation, requester ownership of a batch, and validity of every batch member. Bind native navigation to its selected organization using a non-secret parameter. The browser checks the resource and then streams it directly to disk. The SDK falls back to the signed transport when an older server lacks the content route.

## Consequences

Current requests carry no signature in their address. Earlier clients can still request signed links. The content routes preserve attachment disposition, range behavior and private cache policy.
