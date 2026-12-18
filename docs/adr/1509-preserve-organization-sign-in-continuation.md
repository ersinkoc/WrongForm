# ADR 1509 — Preserve organization sign-in continuation

Status: Accepted

## Context

The organization shell already distinguishes session renewal and verification.
The sign-in page drops renewal when switching methods, so a user with a live
general account session can be redirected before completing sign-in.

## Decision

Use the validated organization continuation mode in the sign-in entry and
local recovery navigation. Show its heading and prefill the known account's
editable email. Carry the mode, organization and existing return address
through method changes and recovery navigation within the browser.

## Consequences

The user can change methods without losing the re-entry context. Sessions,
authentication requirements and the destinations of emailed links retain their
existing contracts.
