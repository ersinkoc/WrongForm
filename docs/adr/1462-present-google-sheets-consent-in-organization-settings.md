# ADR 1462 — Present Google Sheets consent in organization settings

Status: Accepted

## Context

The organization connection API requires a spreadsheet ID, a same-browser consent journey and a file grant. Managers need to complete that journey from the existing Plugins screen.

## Decision

Show the Google Sheets connection to organization managers when the installation has enabled its OAuth client. Accept an existing Google Sheets link or file ID. Use the SDK’s tenant-scoped session requests and restrict consent navigation to Google's authorization endpoint.

A bound denial consumes the pending state and returns to Plugins with a fixed cancellation status. Provider connection failures return a fixed file-access status. Valid consent returns to Plugins, which displays the stored connection and available grid tabs. A failed replacement leaves the existing grant active.

## Consequences

The management screen works with files granted to the configured OAuth application. The browser handles navigation and file metadata. OAuth credentials remain on the server.
