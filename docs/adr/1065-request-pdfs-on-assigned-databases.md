# ADR 1065 — Request PDFs on assigned databases

Status: Accepted

## Context

The admin can view archived PDFs on an assigned database and its worker can now process new render jobs.

## Decision

Create, regenerate and read document jobs on the current content database. Check primary permissions, workspace, providers and organization archival settings. Have the response document list use the same provider resolution for its generate action.

## Consequences

The admin can request a PDF in the response inbox and follow the job to its archived output. Retrying the same request reuses the recorded job.
