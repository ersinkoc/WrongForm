# ADR 1085 — Enforce retention on assigned databases

Status: Accepted

## Context

An assigned database contains the published form, responses, legal holds and retention progress. The organization minimum and current assignment remain on the primary.

## Decision

Run the existing UTC schedule on the assigned worker. Read the primary minimum and use the longer of that minimum and the current published rule. Recheck assignment, target ownership, active status, and the legal hold before applying the existing action or resuming file removal. Record permanent effects on the target and use the existing core event audit on the primary.

## Consequences

The existing age, hold, and approved deletion rules apply. A retained primary copy is ineligible while the organization is assigned. Interrupted private file removal resumes from the target cursor.
