# ADR 0983 — Copy tenant webhook state to a dedicated database

Status: Accepted

## Context

Webhook registrations, delivery records and attempts together describe what has been sent and what remains eligible for retry. A redelivery points to an earlier delivery. Both partitioned and unpartitioned installations maintain a delivery identity registry.

A webhook registration has a foreign key to the organization table. The reserved target starts with an owner marker and needs a local row to satisfy that constraint.

## Decision

`copy-webhooks --offline` copies registrations, deliveries and attempts for the selected tenant in one target transaction. It inserts delivery parents before their redeliveries and verifies the registry rebuilt by PostgreSQL triggers. The command keeps prepared payloads, attempt counts, retry times and recorded outcomes, and fails if the target has missing, differing or extra data after the copy.

In that transaction, add an organization row with the reserved ID, a fixed staging plan, a suspended status and empty settings. Require the exact staging values on repeat runs and reject a target with another organization row. The primary database retains organization identity, plan, memberships, and routing authority.

## Consequences

Identical records can be staged again during maintenance. Signing keys remain in the primary secret store. The staging command does not enqueue jobs, activate the target, or contact webhook endpoints.
