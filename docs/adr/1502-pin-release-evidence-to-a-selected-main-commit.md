# ADR 1502 — Pin release evidence to a selected main commit

Status: Accepted

## Context

The release evidence workflow uses the commit at the tip of main when it
starts. Main can advance while an earlier candidate's checks finish.

## Decision

Accept an optional full candidate SHA when dispatching the workflow on main.
Require the selected commit to be in the history of the dispatch revision.
Run the evidence tooling from the dispatch revision and use the selected SHA
for source review, artifact lookup and verification. An empty input uses the
dispatch revision. Continue requiring the candidate's own main push CI run.

## Consequences

Reviewers can reuse finished evidence for the selected commit while development
continues on main. The readiness result still reflects that candidate's
release gates.
