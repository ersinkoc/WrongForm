# ADR 1626 — Make local password recovery retryable

Status: Accepted

## Context

The password recovery screen treats a failed provider discovery request as
an unavailable method. It also lets a user edit credentials while a request
is already using the submitted values.

## Decision

Show a discovery failure and allow discovery to be retried. Show that
recovery is unavailable only after a successful discovery response leaves
no usable method. A received recovery proof opens its confirmation form
independently of discovery.

Keep the submitted inputs read-only until the request settles. Restore
editing after a failed request so the user can correct the values and retry
with the current proof.
