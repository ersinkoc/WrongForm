# ADR 1524 — Notify admin tabs through browser storage

Status: Accepted

## Context

Confirmed sign-out relies on a same-origin BroadcastChannel message to
conceal protected views in other tabs. Some browser contexts cannot open
that channel.

## Decision

Also emit a same-origin storage event by writing and immediately
removing a fixed termination marker. Listen to both transports, accept
only the matching marker from local storage, and use the existing
conceal-and-revalidate path once. Emit the marker after the same
confirmed server responses that trigger BroadcastChannel.

## Consequences

The fallback carries no account or credential data. When both browser
transports are unavailable, normal session revalidation still applies.
