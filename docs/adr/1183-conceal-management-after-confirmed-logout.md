# ADR 1183 — Conceal management after confirmed logout

Status: Accepted

## Context

A confirmed sign-out message previously waited for another profile check. An in-flight check or unavailable connection could leave the old interface visible. Management dialogs may render outside the application root.

## Decision

On the existing same-origin notification, cancel any in-flight profile check, conceal the entire management body, and reset the management shell before checking the session again. Apply the same body-level concealment when preserving a management document in browser history. The notification carries no identity data and cannot grant access. A logout request that fails before server confirmation continues to show the existing failure state.

## Consequences

An unavailable profile endpoint cannot keep the previous management view or its dialogs visible after a confirmed sign-out. The next management view requires the normal profile request.
