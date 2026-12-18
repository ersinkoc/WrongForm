# ADR 1515 — Focus native iPhone email code entry

Status: Accepted

## Context

Native iOS 16.0 loaded the published form and displayed the email verification
dialog. SafariDriver could not enter the expected value in the generic dialog
input.

## Decision

Wait for the enabled one-time-code control and target it by its autocomplete
attribute. Apply the existing focus and exact-value checks before submitting
the code. Record code-entry failures separately from dialog startup.

## Consequences

The probe still uses native WebDriver keys and the original verification
endpoint. Code-entry diagnostics contain control state and lengths. They
omit the code and the dialog screenshot.
