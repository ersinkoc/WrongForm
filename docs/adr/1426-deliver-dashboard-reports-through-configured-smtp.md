# ADR 1426 — Deliver dashboard reports through configured SMTP

Status: Accepted

## Context

A planned dashboard report may outlive the schedule or permissions that created it. The PDF renderer returns bytes without creating a stored file.

## Decision

Consume the private delivery request on the active content database. Require the current schedule revision, owner, workspace, recipient and SMTP configuration. Use the existing tenant or installation SMTP relay. An enabled PDF schedule also requires its current private renderer.

Use the dashboard route with its organization selector for links. For PDF delivery, compare the authorized print content again after rendering. Retry with fresh content if it changed and stop delivery when the schedule or recipient is no longer eligible.

Pass PDF bytes through the additive prepared PDF field. SMTP accepts one prepared attachment up to 8 MiB for the dashboard report template. It validates the PDF signature and filename. The generated report is kept in memory through delivery.

## Consequences

The existing event claim controls duplicate handling and retries. The link still requires an authorized session. Email addresses and report contents stay out of event payloads.
