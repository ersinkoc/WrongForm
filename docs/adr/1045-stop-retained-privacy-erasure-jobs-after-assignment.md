# ADR 1045 — Stop retained privacy erasure jobs after assignment

Status: Accepted

## Context

A queued privacy erasure job can remain in the primary database after the organization receives a dedicated database. Both databases refer to the same private file objects.

## Decision

The primary job verifies shared placement under the tenant row lock before applying redaction, deleting private objects, or recording a terminal failure. A superseded job makes no changes. The existing approval scope and hold checks apply to active shared jobs.

## Consequences

Retained jobs cannot remove private bytes used by an assigned organization or overwrite copied request progress. A valid shared retry can still resume its original scope.
