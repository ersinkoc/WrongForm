# ADR 1584 — Clean up interrupted installation secret writes

Status: Accepted

## Context

The Compose and local installers write secrets to a private temporary file
before publishing them. A filesystem write failure can leave a partially
written temporary file because cleanup starts after writing finishes.

## Decision

Create the temporary file exclusively and enter cleanup as soon as creation
succeeds. Close the file before publishing it. On failure, remove the
temporary file owned by the current writer and preserve any published file.
Keep the existing first-writer and atomic replacement rules.

## Consequences

Handled filesystem failures leave no partial secret when the file can be
removed. An open failure gives the writer no file to clean up. Recovery
after a process kill or storage failure that also prevents cleanup is
outside this guarantee.
