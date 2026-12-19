# ADR 1649 — Check feature subtasks in candidate readiness

Status: Accepted

## Context

The release checklist requires Phase 8 feature work to be complete. The
candidate report currently reads only the 15 parent tasks. A completed
parent can hide unfinished work in its family.

## Decision

Require the 15 parent tasks and every subtask in those families declared
in the candidate's phase file. Report each status by task ID. An open,
pending-approval, duplicated, or invalid task keeps acceptance open.
Check publication work separately through the release checklist.

## Consequences

New feature subtasks automatically enter the readiness report. Reviewers
can locate unfinished work by its specific task ID.
