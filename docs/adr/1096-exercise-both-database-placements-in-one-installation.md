# ADR 1096 — Exercise both database placements in one installation

Status: Accepted

## Context

Separate database integration tests and a shared Docker deployment test cover different parts of organization routing.

## Decision

Run the packaged editor, public form, inbox, private webhook, email receipt and workbook checks for shared and assigned organizations in one disposable installation. Prepare the assigned fixture using the offline copy and activation commands. Initialize its local response key through the organization API. Verify where the new responses and key are stored.

## Consequences

The packaged deployment covers both placements with the same application, notification channel and browser checks. The production copy command retains its staging behavior.
