# ADR 1597 — Reject work when the renderer is unready

Status: Accepted

## Context

The renderer health endpoint can report an unavailable Chromium process
while the authenticated document routes still admit work. A generic
startup message also hides which stage prevents a pod from becoming ready.

## Decision

After authentication, reject an unready renderer before reading a new
request and check readiness again after waiting for a worker slot and
reading the body. Mark it unready as soon as shutdown starts. Log fixed
startup stage names and omit raw errors and supplied configuration values.

## Consequences

Clients receive the existing retryable unavailable response. Operators
can distinguish configuration, TLS, Chromium and listener startup failures.
