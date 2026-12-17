# ADR 1419 — Show workflow metrics on dashboards

Status: Accepted

## Context

Dashboard owners need to monitor approvals, deadlines, and queues alongside form conversion.

## Decision

The workflow widget stores the source form, workflow, its published version at selection time, and a 7, 30 or 90 day window. Reuse the workflow report's step counts, measured timings and current waiting bands from ADR 1374.

Each query checks the viewer's current analytics permission in the form workspace, the dashboard workspace scope, and the workflow's relationship to the form. Unavailable sources produce the same 404 as other dashboard widgets.

## Consequences

New workflow publications leave existing cards on their selected version. Cards display aggregates and publication information.
