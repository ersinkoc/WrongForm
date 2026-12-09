# ADR 1115 — Verify default management role contracts

Status: Accepted

## Context

The default roles define how organization members read forms, open creation options, and access administration. The HTTP routes resolve those grants from the selected organization.

## Decision

Check a fixed set of documented management reads with owner, admin, editor, reviewer, and viewer sessions. Each synthetic account belongs to both fixture organizations. Verify expected responses using the ordinary routing and permission resolver.

## Consequences

The PostgreSQL suite verifies the sampled role and organization contracts in both directions. The broader release assessment tracks the remaining surfaces separately.
