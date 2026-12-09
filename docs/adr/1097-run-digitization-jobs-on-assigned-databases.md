# ADR 1097 — Run digitization jobs on the assigned database

Status: Accepted

## Context

Digitization inputs and generated proposals follow the workspace content placement. Provider state, account permissions and usage records stay on the primary.

## Decision

Queue the job on the current content database and use the same placement for progress, proposal reads and form creation. Recheck primary permissions and the current source set before provider calls and result writes. Stop an execution that loses its placement or attempt ownership.

## Consequences

PDF, image and DOCX jobs keep their existing contracts. The same browser can watch authorized progress and create the form from the stored proposal on either placement.
