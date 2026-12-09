# ADR 1021 — Route organization datasets to the assigned database

Status: Accepted

## Context

Published forms can read choice data from an assigned organization database. Administrators need to manage those same datasets.

## Decision

Authorize dataset management against the primary organization and membership records. Route settings, row versions, imports, replay records and their events through the assigned database.

## Consequences

Administrators can update the data that published forms read. Existing revision rules, version pinning, archive behavior and row limits continue to apply.
