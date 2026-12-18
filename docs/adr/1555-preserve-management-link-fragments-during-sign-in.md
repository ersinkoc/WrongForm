# ADR 1555 — Preserve management page fragments during sign-in

Status: Accepted

## Context

Opening a protected management link while signed out drops its fragment on
the way to sign-in. Fragments can identify an in-page destination and are
normally kept out of HTTP request URLs.

## Decision

Carry the validated management path and query in `returnTo` and the page
fragment in a separate, encoded `#returnTo=` value on browser-generated
sign-in and setup links. Reconstruct the local destination before applying
the existing route exclusions. Keep reading links that already place the
fragment in the query value. Email password recovery retains its separate
proof fragment.

## Consequences

First setup, password sign-in, MFA, and sign-in method switches preserve the
original page destination. The existing email and federation APIs still
receive the validated return destination through their request bodies.
