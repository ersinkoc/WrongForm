# ADR 1534 — Build plugin evidence for a selected main commit

Status: Accepted

## Context

A release candidate can come from main history. When its compatibility
catalog is missing, a new scheduled or manual build normally checks
the current tip of main.

## Decision

Let a manual compatibility run on main check a full ancestor commit SHA.
Record the commit actually checked out with the catalog digest and run
ID. The release checker can use a nominated successful manual run from
the same repository and workflow. It still verifies the selected
candidate SHA, catalog bytes and complete first-party inventory.

## Consequences

Release review can obtain a compatibility catalog for an earlier
candidate while development continues on main.
