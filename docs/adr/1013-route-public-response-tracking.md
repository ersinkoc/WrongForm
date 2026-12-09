# ADR 1013 — Route public response tracking

Status: Accepted

## Context

Public tracking links need to find the current response after a move to a dedicated database. New responses are written directly to that database.

## Decision

Store only a separate routing digest and organization ID on the primary before returning a dedicated response receipt. Use the existing target-side token digest to authorize tracking, and read the published workflow and response status there. Confirm workspace availability on the primary. Retained source records locate older links, and the target revalidates the token and response eligibility.

## Consequences

Receipt replay repairs missing routing metadata and returns the same link. Public responses retain the same shape and rate limit. An unavailable target fails closed.
