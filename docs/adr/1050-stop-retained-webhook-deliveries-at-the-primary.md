# ADR 1050 — Stop retained webhook deliveries at the primary database

Status: Accepted

## Context

After assignment, the primary database can retain pending webhook deliveries and previously queued jobs. The receiver must get one delivery sequence from the database that owns it.

## Decision

The primary dispatcher selects only shared tenant deliveries. Before calling the sender, the primary worker checks placement while holding the tenant row lock through delivery. A job that has lost ownership leaves the retained delivery untouched.

## Consequences

A receiver gets no extra request from the old database. Shared tenants keep their existing payload, retry, and endpoint availability rules.
