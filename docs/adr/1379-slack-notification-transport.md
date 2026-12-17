# ADR 1379 — Slack notification transport

Status: Accepted

## Context

Slack incoming webhooks publish to the channel selected when the hook was created. The URL itself contains the credential. WrongForm workflow configurations and event payloads can be inspected separately from tenant secrets.

## Decision

Add `notify-slack/channel` over the existing SDK notification and filtered network interfaces. Accept only the standard HTTPS `hooks.slack.com/services/…` origin and path. Reject redirects. Carry the credential in provider configuration and expose a tenant secret declaration for later delivery wiring.

Accept prepared submission, task and workflow references. Build fixed plain-text messages using only validated identifiers and response numbers. Return success for Slack's `200 ok` response. Report transport and provider errors with a fixed message and numeric status where available.

## Consequences

Installation registers the channel. Event subscriptions and the workflow delivery UI use it in a separate task. This provider never repeats a POST inside a delivery attempt.

[Slack incoming webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)
