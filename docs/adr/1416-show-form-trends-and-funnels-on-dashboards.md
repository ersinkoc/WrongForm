# ADR 1416 — Show form trends and funnels on dashboards

Status: Accepted

## Context

Dashboard counters show totals. Owners also need to see how form activity changes and how many interactions reach each stage.

## Decision

The analytics plugin registers a daily trend widget and an interaction funnel. Both use the same authorized form metrics capability and its thirty completed UTC days. The reader returns ordered days including zeros, and the funnel exposes view, start and submission counts. The existing widget endpoint validates the response variant before returning it.

## Consequences

Existing counters retain their response shape. Dashboard readers gain chart variants and the Admin chart components provide accessible daily data and labeled stage counts.
