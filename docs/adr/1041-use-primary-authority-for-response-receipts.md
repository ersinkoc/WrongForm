# ADR 1041 — Use primary authority for response receipts

Status: Accepted

## Context

A response receipt uses the pinned form publication and, when available, a protected recipient or document on the assigned database. Current branding, SMTP settings, and the audit chain stay on the primary database.

## Decision

Read the receipt recipient, publication, tracking reference, and PDF on the assigned database. Use the primary transaction for workspace status, branding, origin, SMTP configuration, and the protected read audit. Keep receipt outcomes with the response.

## Consequences

Receipt delivery uses current installation settings. Protected recipients retain the existing encryption and disclosure rules, and the audit record remains in the organization’s primary chain.
