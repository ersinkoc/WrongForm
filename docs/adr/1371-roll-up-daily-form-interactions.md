# ADR 1371 — Roll up daily form interactions

Status: Accepted

## Context

Interaction events arrive in batches and can be replayed. Reports need repeatable totals across form versions, tenant database assignments, and transitions around midnight.

## Decision

Summarize closed UTC days nightly at 03:10. Each receipt marks its day pending in the same transaction. The first run seeds pending days from existing events. Each tenant transaction locks one pending day, recalculates its rows and records completion. A concurrent batch marks the day pending again after the worker finishes.

Count each funnel step once per session, form version and day. Assign the day's first event locale and coarse device class to that session. Restricted events use unknown values for both dimensions. Store counts and summed milliseconds for page and field statistics. Attribute abandonment to the last eligible field interaction before the final abandonment that day, using server receipt time and the order inside a batch. Earlier event rows without batch metadata use the stored row ID to break timestamp ties. Sessions with a submission on the same UTC day do not contribute abandonment.

## Consequences

The application role computes totals inside the active tenant database. Tenant moves copy raw events, summaries and pending work together. An owner function acquires the fixed analytics table locks for the platform copy role, which keeps its read and insert grants. This worker preserves raw events and does not implement retention.
