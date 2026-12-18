# ADR 1570 — Remove only verified repeated iPhone input

Status: Accepted

## Context

An iOS 16.0 form rehearsal observed 65 characters for a 22-character
field after the native retry and prefix completion. The diagnostics
recorded counts and state, without recording the field value.

## Decision

After the second native attempt and any prefix completion, allow one
native Backspace for a selection containing only verified repetition.
Keep the first full expected value and compare the suffix against the
beginning of two more copies. Require focus, connection and the exact
selection range before sending the key. Verify the entire value again
before the journey advances.

## Consequences

Full or partial trailing repetition can be removed within the existing
input attempt limit. Other contents fail with the existing diagnostics.
