# ADR 1196 — Stream management attachments with live authorization

Status: Accepted

## Context

The inbox downloads private response attachments from a signed address. An issued address can continue to serve a file after the account's workspace permission changes. The browser also needs to keep streaming large attachments directly to disk.

## Decision

Add an authenticated `GET` and `HEAD` on `/api/v1/files/{fileId}/download`. Use the same response, organization, workspace, publication-based sensitivity and clean-file checks as the legacy grant. The URL may include a non-secret organization identifier to pin the active browser scope. The native action uses an authorized HEAD to report errors, followed by a browser download that repeats every authorization check.

Reuse the private file stream and primary encryption keys, including for assigned content. Record the sensitive access grant before starting a direct GET stream. HEAD sends metadata and does not issue a grant. Keep the existing signed-link API for compatible clients. The SDK's blob download uses the authenticated route and falls back only when an older server lacks it.

## Consequences

The inbox download address contains no capability, and current access is checked when bytes are requested. Legacy signed URLs retain their original lifetime.
