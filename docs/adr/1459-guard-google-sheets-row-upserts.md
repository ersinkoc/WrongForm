# ADR 1459 — Guard Google Sheets row upserts

Status: Accepted

## Context

Phase 8 requires Google Sheets delivery to survive a lost response and quota retries. An unconditional append can create duplicate answers after either failure.

## Decision

Give each delivery a reserved positive developer metadata ID in the selected spreadsheet. Create the row below the header, its metadata and its initial values in one atomic Sheets batch. Use the same ID on retries. Verify the metadata belongs to the expected submission and tab before writing through a data filter. The first column holds the submission ID.

Write form values as literal strings, numbers, or booleans. A missing value clears the corresponding cell. Treat throttling, transient API failures and uncertain replies as retryable. Keep authorization, row allocation and job scheduling in the integration layer.

## Consequences

The transport accepts an access token and a reserved row identity. It makes no calls until invoked and exposes provider failures without response bodies. Its initial acceptance test uses a local protocol fixture.

[Google Sheets developer metadata](https://developers.google.com/workspace/sheets/api/guides/metadata) · [Atomic updates and quotas](https://developers.google.com/workspace/sheets/api/limits)
