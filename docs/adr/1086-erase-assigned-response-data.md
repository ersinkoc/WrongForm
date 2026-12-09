# ADR 1086 — Erase assigned response data

Status: Accepted

## Context

An assigned organization keeps the approved response scope and file cleanup cursor on its content database. Its active member permissions and encrypted request address remain on the primary.

## Decision

Review and lock the scope on the assigned database using the canonical address. Check the existing approval, canonical membership and active placement before invoking the platform-only redaction operation on the verified owner. Keep its existing response locks and scope revision rules. Remove the canonical address after the target redaction commits, and resume the same request if that step is interrupted.

## Consequences

The existing confirmation, redaction, legal holds, and storage cleanup rules remain in force. Completion requires address removal and successful private file cleanup. The canonical audit preserves the approving actor.
