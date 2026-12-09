# ADR 1155 — Revalidate restored management sessions

Status: Accepted

## Context

The management application has a full-document sign-out flow. Other tabs and browser history snapshots can retain the previously authenticated interface.

## Decision

Notify same-origin management tabs after a successful logout, sign-out-everywhere or authenticator removal. The message carries no account or credential data. Check the current profile when a tab becomes visible or is restored. Conceal a document entering the back-forward cache and reveal it after the active account and organization are confirmed. Refresh the management shell when the cookie or scope changes, when the profile returns 401, or when a restored page cannot be verified.

## Consequences

The browser can discard stale rendered state without an idle polling loop. The UI does not treat the browser message as authentication. Saved editor scenarios and language preferences keep their existing storage behavior.
