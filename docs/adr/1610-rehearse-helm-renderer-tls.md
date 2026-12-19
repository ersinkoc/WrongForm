# ADR 1610 — Rehearse Helm renderer TLS

Status: Accepted

## Context

The split Helm document rehearsal has a private renderer but cannot
exercise the chart's verified HTTPS option.

## Decision

Allow the document rehearsal to select TLS explicitly. Generate a
temporary CA and a serving certificate for the renderer Service, and
project their files through the chart. Verify the TLS configuration and
the placement of both Secrets on the observed pods. A successful report
records that TLS was selected and runs the existing document checks.

## Consequences

HTTP rehearsals retain their existing contract. A rehearsal that selects
TLS requires the TLS marker in its verification report. Temporary key
material stays in the rehearsal namespace and its private scratch area.
