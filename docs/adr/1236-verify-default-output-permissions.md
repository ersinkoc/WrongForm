# ADR 1236 — Verify default PDF batch and response export permissions

Status: Accepted

## Context

Batch documents and response exports have requester-specific status,
authenticated streaming and compatible signed downloads.

## Decision

Exercise both output flows in two PostgreSQL organizations with all five
default roles. Run the existing workers against local private storage.
Check the output bytes, status ownership and live permission changes
on the stream and signed download routes.

## Consequences

The report records batch and export permissions separately. A same-role
colleague and a different organization cannot use the requester's output.
