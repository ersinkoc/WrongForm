# ADR 1380 — Opt in to Slack event notices

Status: Accepted

## Context

Organizations may want new response and task notices in a Slack channel. Source events can contain response values. Tenant settings and secrets remain in the authority database when content moves to an assigned database.

## Decision

Use independent tenant switches `submissionNotices` and `taskNotices`, both defaulting to false. An administrator also enables the plugin and stores its `webhook-url` secret. Read settings and the secret from the active authority transaction before delivery.

Schedule the existing outbox consumers for new responses, new tasks and reassigned tasks on shared and assigned databases. Project only the record references and response number required by the Slack templates. Use the existing outbox retry and dead-delivery handling for unsuccessful deliveries.

## Consequences

The channel receives minimal notices after explicit organization opt-in. The delivery framework is at least once. Slack can accept a POST before WrongForm records the acknowledgment, so a retry can repeat a notice.
