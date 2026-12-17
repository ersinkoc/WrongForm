# ADR 1438 — Build the HTTP reference from packaged OpenAPI

Status: Accepted

## Context

WrongForm generates OpenAPI from the routes registered in the packaged HTTP server. The documentation site currently has a component gallery and Markdown guides.

## Decision

Build the static HTTP reference from the exact OpenAPI document captured by the packaged deployment test. Expose one searchable entry per HTTP operation with a stable operation ID link. Display published request and response details and preserve the original document as a download. Localize the interface and retain the operation wording from the contract.

## Consequences

CI can retain the reference and the matching contract without a hosting dependency. The component gallery can still build when no deployment contract is available. Reference generation fails on invalid supplied contracts.
