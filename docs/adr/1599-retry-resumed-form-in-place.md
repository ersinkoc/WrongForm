# ADR 1599 — Retry a resumed form in place

Status: Accepted

## Context

Opening a resume link exchanges its one-time proof for a new session and
removes the proof from the address bar. Reloading after a plugin load
failure loses the session held in that document.
The public response editor already retries in place. A failed runtime
import can remain cached in its document.

## Decision

Omit plugin preloads from resume and response editor documents. Check
the publication's verified plugin URLs with HEAD before importing them.
Keep the redeemed session and bootstrap in the resume document when
field loading fails. The response editor retries with its current proof.

## Consequences

A transient failure detected before import can recover in place. The
proof stays consumed and the session token remains in memory.
