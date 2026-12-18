# ADR 1463 — Bind Google Sheets form mappings to a verified target

Status: Accepted

## Context

A form needs a stable ordered mapping between its response fields and a tab in the organization’s connected spreadsheet. Publishing the form or replacing the connection can invalidate the saved choices.

## Decision

Store one mapping per organization and form in the installation authority alongside the organization connection. Read the form and its current publication through its tenant content placement. Require an organization manager session with response read and export permission in the form workspace. Map distinct top-level, non-sensitive field IDs in order, starting at column B.

Verify the selected tab and available width through the existing file-scoped connection before enabling the mapping. Perform the network call between short authorization transactions. Match the ETag again before committing and bind the mapping to the connection revision and publication ID. Pausing keeps the mapping for later review.

## Consequences

Classify pending OAuth attempts and form mappings as installation authority relations in the tenant move inventory. Form moves retain the organization integration configuration. A changed publication or connection requires the manager to recheck the target. Storing the mapping generates an audit record and performs no spreadsheet write.
