# ADR 1215 — Verify role scope during organization switches

Status: Accepted

## Context

Multiple tabs can share a session while each displays a different organization. The active organization and effective role must be checked when a write reaches the server.

## Decision

Use the existing synthetic role fixture to switch a live session between two organizations. Verify rejection of a write from a stale tab, a current role change, settings writes in the authorized organization and continued operation of another session.

## Consequences

The release evidence covers organization selection and effective permissions in addition to independent sessions fixed to each organization.
