# ADR 1057 — Process webhooks on assigned databases

Status: Accepted

## Context

A moved endpoint still needs its queued deliveries, signing key and automatic pause notices. Those records are split between content storage and installation authority.

## Decision

Plan events, enqueue due deliveries and record attempts on the assigned database using its own worker. Lock the active primary placement before queueing or sending. Read signing keys, organization owners and installation URLs on the primary database. Run the existing sender and endpoint validation for every attempt.

## Consequences

The assigned database owns delivery history and retries. Loss of assignment stops old jobs before an outbound request. Automatic pause notices continue to use current owner accounts.
