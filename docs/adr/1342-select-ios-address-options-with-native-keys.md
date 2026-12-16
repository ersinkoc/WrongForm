# ADR 1342 — Select iOS address options with native keys

Status: Accepted

## Context

The [iOS 16.0 journey](https://github.com/ersinkoc/WrongForm/actions/runs/49903059892/job/153795226765) passed email verification and the experience step. The province option click returned, but the district was still disabled and SafariDriver rejected clearing it.

## Decision

Use the address combobox's keyboard interaction on iPhone. Wait for an editable field, enter and verify the search text, then send native Arrow Down. Check that the focused control references the expected enabled option before sending Enter. Wait for the popup to close and verify the committed label. Keep the desktop pointer interaction.

## Consequences

The test advances to the dependent district only after confirming the province selection. PDF upload, consent and one stored response remain required for the native iOS result.
