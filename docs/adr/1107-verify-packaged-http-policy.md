# ADR 1107 — Verify the packaged HTTP policy

Status: Accepted

## Context

The HTTP router tests verify policy generation. The deployment tests run the same packaged application that operators install.

## Decision

Use the existing disposable deployment to check the login page, an ordinary published form, and an anonymous request for the active account. Assert the browser security headers, the nonce relationship to delivered HTML, and the cache policy. Keep HTTPS header evidence tied to the configured HTTPS test and identify the expected operator evidence in the ASVS checklist.

## Consequences

The deployment check covers both database placements through the existing company flow. It makes read-only requests and uses synthetic form data.
