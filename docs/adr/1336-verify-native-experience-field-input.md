# ADR 1336 — Verify native experience-field input

Status: Accepted

## Context

[An iOS 16.0 run](https://github.com/ersinkoc/WrongForm/actions/runs/49881397955/job/153717676067) reached the experience page and accepted the native Continue command. The address heading did not appear. The proof did not verify the values written to the two required experience fields.

## Decision

Use the established focused native text entry for the company and position fields. Verify each complete value before advancing. When experience entry or navigation fails, save the existing iPhone diagnostics with the wizard heading indicators and counts of empty required or invalid controls. Keep the original error.

## Consequences

The form still has to advance through its normal validation. A focus or value mismatch identifies the control in the error. The diagnostic summary contains no field values.
