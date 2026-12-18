# ADR 1590 — Recheck visible management after an unauthorized response

Status: Accepted

## Context

A management tab verifies its session when it becomes visible or returns
from browser history. A tab that remains visible can receive a 401 after
the session is revoked elsewhere and keep showing the previous document.

## Decision

On a 401 from a same-origin management API, recheck the account's profile
using the existing session watcher. Replace a profile probe that started
before the 401, and coalesce concurrent rejections into that new probe.
Conceal the current view and refresh when the profile confirms that the
session has ended or the authority has changed.

## Consequences

The visible tab reacts to confirmed revocation without waiting for a focus
change. A request failure alone does not discard the current management
document. Existing session and permission checks provide the proof.
