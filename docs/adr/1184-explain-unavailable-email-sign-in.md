# ADR 1184 — Explain unavailable email sign-in

Status: Accepted

## Context

A saved email sign-in URL can outlive the installation's mail configuration. The sign-in screen can then show a password form without explaining the change.

## Decision

When successful provider discovery omits email sign-in, explain its unavailability on URLs that request that method. Show the sign-in options actually supported on the installation and browser. Keep the message independent of the existence or status of any account. Place the link that switches email and password methods with the other sign-in options before the organization provider chooser.

## Consequences

An operator can distinguish installation-wide email availability from a failed credential. Existing methods retain their authentication checks and the selected destination.
