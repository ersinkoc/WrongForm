# ADR 1091 — Scope record maintenance to the current database

Status: Accepted

## Context

The opt-in draft history and respondent record jobs may see old rows retained on the primary after assignment.

## Decision

Apply the existing job schedules to verified assigned databases when their configuration is enabled. Restrict each candidate and deletion to the current placement with a locked primary check. Keep the approved ages, publication boundary, original receipts, and lock behavior.

## Consequences

The shared worker handles shared organizations. The assigned worker handles its own organization. Old copies, current drafts, form publications, response submissions and session rows stay outside the cleanup.
