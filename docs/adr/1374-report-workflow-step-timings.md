# ADR 1374 — Report workflow step timings

Status: Accepted

## Context

Workflow history stores completion time. Active tokens hold the entry time, which is lost once they leave the active state. Automation and human stages need the same duration basis.

## Decision

Store the entry timestamp of each completed token in a separate run column in the transaction that advances the run. For an all-branch join use the earliest arrival at that join. Keep workflow state JSON compatible with existing readers. Count legacy completed steps without deriving unrecorded durations.

Compute analytics for one published workflow version in its form workspace and primary content database. Report completed-step timings, approval decisions, and SLA results for the selected time window. Report age bands for all currently waiting tokens of that version. A due task counts toward SLA when completed, expired or still open past its deadline.

## Consequences

The analytics screen reads aggregate counts and timings. It exposes no workflow state or response content. Tenant moves copy timestamps alongside their runs.
