# ADR 1535 — Run iOS release evidence on a selected main commit

Status: Accepted

## Context

A release candidate with passing main CI may have no native iOS report.
A manual simulator run currently builds the main revision at dispatch,
which may have advanced since that candidate.

## Decision

Let a manual native iOS run on main check a full ancestor commit SHA.
Record the checkout SHA and the workflow run ID in the existing report.
The release review can nominate that successful manual run and must verify
its candidate and the existing iOS 16.0 journey checks.

## Consequences

An earlier candidate can obtain its own native iOS evidence while main
continues to change. Automatic evidence discovery still uses the
candidate's own main runs.
