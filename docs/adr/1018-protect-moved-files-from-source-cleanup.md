# ADR 1018 — Protect moved files from source cleanup

Status: Accepted

## Context

A retained source row can still point at an object in private storage after the organization moves. Its older ownership or expiry can no longer authorize deleting that object.

## Decision

Primary retention workers select only shared organizations for storage deletion. They recheck and lock the canonical placement for the duration of a deletion or retry. Apply this guard to response retention, orphan uploads, and expired exports.

## Consequences

Retained source rows and their objects survive scheduled cleanup after reassignment. The previously approved time windows, legal holds, and ownership checks govern shared organizations.
