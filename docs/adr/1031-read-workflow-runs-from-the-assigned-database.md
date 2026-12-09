# ADR 1031 — Read workflow runs from the assigned database

Status: Accepted

## Context

The response inbox reads from the assigned database. Its workflow tab still reads the former copy on the primary database, which can show a different timeline or omit a newly published manual workflow.

## Decision

Read available manual workflows, workflow runs, and the timeline from the assigned content database. Require current membership and both existing workspace permissions using the primary database. Verify the workspace is still active there. Keep timeline labels bound to the run’s published version.

## Consequences

The workflow tab sees the same response placement as the rest of the inbox. The timeline returns existing public fields, keeping step inputs and outputs private.
