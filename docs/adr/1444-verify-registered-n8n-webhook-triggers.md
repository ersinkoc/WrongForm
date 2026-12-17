# ADR 1444 — Verify registered n8n webhook triggers

Durum: Kabul edildi

## Context

WrongForm issues an endpoint-specific signing secret when an organization
registers a webhook. n8n holds that secret in its encrypted credential store.

## Decision

An organization administrator registers the trigger’s HTTPS production URL
using the existing webhook screen or API and transfers the endpoint ID and
secret into n8n. The WrongForm settings page displays the endpoint ID.
On activation, the trigger reads that endpoint through the
organization API, confirms the exact URL and rejects archived registrations.
The WrongForm administrator controls event scope and delivery status.

Verify each request over the original bytes with the SDK’s five-minute
signature verifier. Emit only the signed event after successful verification.
Bundle the standalone SDK verifier into the n8n package. Pin host build types
to a release that uses the fixed validator and resolve its semver dependency
to 7.8.6.

## Consequences

The endpoint ID and signed event ID can identify repeat deliveries. Workflow
authors can deduplicate by signed event ID when subsequent steps need it.
The signature secret stays in a credential and never enters workflow output.
