# ADR 1109 — Verify browser session rotation

Status: Accepted

## Context

The packaged installation smoke test signs in through the browser and verifies the administrator's second factor. Cookie attributes and rotation are also part of the browser session contract.

## Decision

Check the session and CSRF cookie attributes before and after the authenticator completes. Require both opaque values to change across the transition, and use the existing logout test as evidence of server-side session termination.

## Consequences

The install and restart paths verify the session transition without logging credentials. The app's production configuration continues to determine its public HTTPS origin.
