# ADR 1543 — Bind password recovery to the current email link

Status: Accepted

## Context

The login document keeps an email recovery proof in memory after removing
its fragment from the address bar. Opening a second link in the same tab
updates the address, while a mounted reset form can retain the first proof
and its password inputs.

## Decision

Replace the in-memory proof and remount the reset form when a new email
fragment is opened. Remove the fragment after capture. Clear the saved
form when history leads to an address from which the proof was removed.
Submission continues to require explicit user input and uses the existing
browser-bound recovery endpoint.

## Consequences

The form starts with empty password and factor fields for each email link.
After capture, its history entry contains the scrubbed address.
