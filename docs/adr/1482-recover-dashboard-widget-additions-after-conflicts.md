# ADR 1482 — Recover dashboard widget additions after conflicts

Status: Accepted

## Context

Adding a widget edits the entire dashboard definition. A concurrent change can
invalidate the saved revision while the owner is configuring the new widget.

## Decision

After a stale revision response, keep the widget dialog open and disable
saving until the owner reloads the stored dashboard. Keep their inputs and
recompute placement against the reloaded layout. Refresh the authorized form
choices and require the selected source to remain eligible. The owner submits
again to append the widget using the current revision.

## Consequences

Concurrent edits survive. If a form drops out of scope or the widget no
longer fits, the dialog reports the current state and blocks the write.
