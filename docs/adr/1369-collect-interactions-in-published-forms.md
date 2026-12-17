# ADR 1369 — Collect interactions in published forms

Status: Accepted

## Context

The public analytics endpoint accepts authenticated batches. The runtime needs to collect form interaction metadata only when the installation and the pinned publication both enable it.

## Decision

Advertise availability as an optional bootstrap flag. Batch up to 32 events in memory and send with the respondent SDK. Use authenticated keepalive delivery immediately after a successful submission and on page exit. Analytics delivery is best effort and uses neither local storage nor retries.

Record the displayed wizard page or the active page among the rendered single-form sections. Record focus transitions at the field boundary and map validation errors to the bounded categories. Apply GPC and DNT in the browser as well as on the server. Skip sensitive and excluded fields. A page cached for back/forward navigation does not count as abandonment.

## Consequences

The respondent flow can open, validate, and submit independently of analytics delivery. No form values, validation messages, or browser identifiers are added to the event body.
