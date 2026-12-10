# ADR 1260 — Preserve the local organization sign-in target

Status: Accepted

## Context

An organization sign-in link prefills the organization slug for work
account discovery. After password authentication, the ordinary return
path drops that slug and opens the generic organization chooser.

## Decision

Carry the valid organization slug to the local sign-in destination.
Resolve it against the authenticated account's memberships. Confirm
switches through the existing CSRF-protected session endpoint. Show the
existing unavailable-link screen when the account lacks membership.
Remove the slug hint after reaching the requested organization.

## Consequences

The local sign-in flow follows the shared link and preserves its page
destination. Account and platform pages stay independent of this hint.
Work account provider requests retain their existing return addresses.
