# ADR 1650 — Focus checkout preparation issues

Status: Accepted

## Context

Checkout preparation validates the response again and can reject a
buyer field before contacting the payment provider. The form currently
shows a generic error even when a field can be corrected.

## Decision

Map correctable checkout data errors to the active published form fields.
Return localized generic messages and form paths. Unmapped errors keep
the existing generic response. The runtime uses the submission issue
flow for checkout preparation, including wizard navigation and focus.
Submitting corrected answers requires an explicit action.

## Consequences

Respondents can correct the indicated answers before a checkout is
reserved. Provider diagnostics and field values remain private.
