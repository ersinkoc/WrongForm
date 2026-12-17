# ADR 1414 — Query dashboard metrics with viewer permissions

Status: Accepted

## Context

Sharing a dashboard must preserve access checks on its source forms. Dashboard widgets need aggregate data inside the current tenant transaction.

## Decision

Resolve a widget by its saved ID on the visible dashboard, then invoke its current enabled plugin. Pass request-scoped form metrics through the public SDK. Resolve current viewer permissions in the primary transaction and require analytics read access to the source form. When the dashboard has a workspace, the source must belong to it. Return only the declared metric model and prevent caching.

## Consequences

The analytics plugin contributes counts for views, starts and submissions over the last 30 completed UTC days. Admin can place these cards in available grid cells. A missing source, unavailable plugin or inaccessible form yields an unavailable card. Later widget types can add explicit read capabilities and result models.
