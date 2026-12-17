# ADR 1411 — Store and validate analytics dashboard layouts

Status: Accepted

## Context

Form and workflow analytics each have working reports. Dashboard editing needs a persistent layout and stable plugin widget contracts while the remaining analytics retention work proceeds.

## Decision

Store dashboard definitions in the analytics plugin schema, with tenant RLS, a creator and a revision. Use the same definition schema for storage and dashboard editing. Each widget has one position in a twelve-column grid. Reject duplicate widget and role keys, unplaced widgets, overlaps and positions outside the grid. Dashboard widget registration validates metadata, supplies the normalized configuration to the query and invalidates queries on plugin shutdown.

## Consequences

Analytics tenant assignment copies dashboard definitions with the existing analytics inventory. The dashboard API can apply ownership, workspace and sharing checks to the saved definitions. Scheduled delivery uses its own configuration and execution task.
