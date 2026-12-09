# ADR 1138 — Make sign-out reachable in management editors

Status: Accepted

## Context

The standard management shell exposes sign-out. The fullscreen editors and authenticated organization chooser use separate layouts.

## Decision

Give the fullscreen management routes a shared header with a visible sign-out action. Keep the header available during loading and editor recovery. Ask for confirmation before revoking the session because editors can contain unpublished changes. After the server confirms sign-out, unmount the editor and return to sign-in. An unsuccessful request keeps the editor open. Show sign-out on authenticated organization entry and account transition screens.

## Consequences

Users can end a session from the page they are working on. The editor keeps its own toolbar and scroll region. Sign-out continues to revoke only the current application session.
