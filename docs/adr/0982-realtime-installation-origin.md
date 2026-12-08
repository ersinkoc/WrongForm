# ADR 0982 — Use the installation origin for realtime connections

Status: Accepted

## Context

The setup wizard saves the public URL in PostgreSQL. Realtime connections used the startup configuration, so the browser could load the admin app and still receive a 403 when opening its notification or editor connection.

## Decision

Resolve the public URL from the installation settings for each new WebSocket connection. Use the deployment URL when no installation URL has been saved. Require an exact Origin match and use the same URL for the configured hostname check and session authentication.

## Consequences

Completing setup takes effect for new realtime connections without restarting the API. Each upgrade reads the installation settings and still requires an active organization session.
