# ADR 1658 — Separate packaged sign-in from Compose CI

Status: Accepted

## Context

The Compose job runs independent SMTP and WebAuthn browser smokes
between deployment checks. In CI run 50480704240 that step took
4 minutes 20 seconds of the 13 minute 29 second Compose job.

## Decision

Move the two browser smokes to an independent job that loads the same
verified application and PostgreSQL images. Keep both smokes required.
Use the WebAuthn artifact from this job and OpenAPI from the Compose job
for authorization evidence. Preserve evidence upload when WebAuthn
passes and the independent SMTP smoke fails.

## Consequences

Compose and packaged sign-in can start as soon as the shared images are
available. They use independent runners and installation fixtures.
The final CI check requires both outcomes.
