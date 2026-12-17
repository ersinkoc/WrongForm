# ADR 1381 — Deliver Slack workflow notices

Status: Accepted

## Context

Workflow authors need a Slack channel outcome in the existing notification step. The organization manages a single encrypted Slack webhook URL.

## Decision

Offer Slack in the step editor when the organization channel is ready and the author has organization plugin management and workspace response read authority. Validate the same conditions at publication and recheck the published actor's current authority at delivery.

Queue only the run and token identifiers in the transactional outbox. The consumer locks the live run, checks cancellation and existing results, and resolves the current organization secret. Send only run and response references. A successful provider response advances the step as `sent`. A disabled channel, revoked authority or failed provider attempt advances it as `failed`.

## Consequences

Existing email and in-app notification paths retain their recipient rules. Slack notices run on shared and assigned databases. As with other outbox-backed external delivery, a lost acknowledgment can repeat a message.
