# ADR 1197 — Stream response exports with live authorization

Status: Accepted

## Context

The inbox acquires a signed URL before downloading an export. Grant issuance and download already enforce the same current requester, tenant, workspace and export permissions. The browser needs to stream large exports directly to disk.

## Decision

Provide authenticated GET and HEAD on `/api/v1/exports/{id}/content` using the existing authorization and file availability checks. An optional non-secret `tenant` parameter must match the resolved tenant. The inbox checks HEAD before starting its native download. GET independently verifies requester identity and kind, current workspace access, both response permissions, the file association and the file's status and expiration.

Keep the signed URL endpoint and its existing signed download route for compatible clients. The SDK streams from the authenticated endpoint and falls back only to a server that reports the new route does not exist.

## Consequences

Current download addresses contain no signature. Attachment, range and cache handling, CSV encoding and export retention follow the existing contract.
