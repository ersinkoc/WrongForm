# ADR 1039 — Use primary authority for team email

Status: Accepted

## Context

Team notifications are planned from the form publication stored with the response. Membership, SMTP credentials, branding, and the installation URL can change independently on the primary database.

## Decision

Use the response’s database for the publication, event, and delivery outcome. Resolve team recipients and recheck member permissions on the primary database. Use the same primary workspace, branding, installation URL, and SMTP settings at delivery time. An archived workspace produces no new deliveries.

## Consequences

The existing encrypted recipient payload and retry semantics stay with the response. Membership changes take effect before a queued message is sent.
