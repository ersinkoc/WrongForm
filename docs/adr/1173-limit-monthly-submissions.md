# ADR 1173 — Track and limit monthly submissions

Status: Accepted

## Context

Organization plans define `submissionsPerMonth`. The current submission path only enforces publication and link limits. Organization usage shows no submission count.

## Decision

Count accepted responses for the UTC month in the active content database. Seed the current month from retained responses during migration. An insert into the active response table increments its monthly counter in the same transaction. The trigger survives response table partition cutover. Offline moves copy the counter without counting copied rows again.

Use the plan from the installation database and the post-insert count to enforce the configured limit before the transaction commits. A null or omitted limit is unlimited. At capacity, return `402 quota.submissions` for new responses. Replayed receipts, rejected responses and failed transactions consume no capacity. Later response edits, deletion and anonymization leave the aggregate count in place.

## Consequences

Organization usage reads the count from the database that accepts responses. Older application binaries continue incrementing the database counter after the migration. Enforcement starts when the updated application handles the submission.
