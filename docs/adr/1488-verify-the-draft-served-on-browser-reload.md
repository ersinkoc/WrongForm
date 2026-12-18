# ADR 1488 — Verify the draft served on browser reload

Status: Accepted

## Context

The Linux browser matrix checks the saved draft through the fixture API and
then checks that the edited field is visible after a browser reload. The
final assertion used Playwright's five-second default. A hosted Edge run
timed out on that assertion after the fixture API had confirmed the edit.

## Decision

On reload, inspect the browser's own draft response for the saved revision
and field identity. Wait for the field to render using the existing
20-second editor budget. Include the browser, storage placement and
revision in assertion diagnostics.

## Consequences

The matrix can distinguish a slow launch from an old draft or missing
field. The same browser versions and storage placements remain required.
