# ADR 1119 — Verify audit JSONL record encoding

Status: Accepted

## Context

The local audit archive stores one proof record per JSONL line. An ordinary audit value may contain Unicode text, line breaks, and tabs.

## Decision

Exercise a multiline audit value in the existing PostgreSQL cutover and CLI test. Check the exported line count and the decoded value. Verify the archive using the offline CLI.

## Consequences

The test covers the JSONL record boundary and original value across the audit table transition.
