# ADR 1141 — Bind federation reauthentication to the current session

Status: Accepted

## Context

An organization account can inspect its provider-scoped sessions. Closing them requires recent verification and must respect the same scope.

## Decision

Start reauthentication from Account security using the current session and CSRF proof. Choose the active provider and revision from that session. Store its session ID and credential digest in the existing one-time browser state.

On callback, require the signed authentication time from ADR 1140 and a linked subject for the same account. Verify the unchanged credential, active organization, membership, provider and revision. Rotate the token and CSRF credential on the original session. Record the signed time without changing the session deadline, MFA record or account membership. Return to Account security to confirm the action.

## Consequences

Single-session revocation and signing out everywhere require recent verification. Federation bulk actions operate on the visible account, organization, provider and revision scope. A failed or outdated provider callback leaves the original browser session intact.
