# ADR 1211 — Publish packaged passkey authorization evidence

Status: Accepted

## Context

The packaged browser exercise uses Chromium WebAuthn and the real passkey provider against Docker Compose. Its release evidence belongs alongside the operation evidence from PostgreSQL tests.

## Decision

Run the passkey browser exercise in deployment CI and assert the registration, sign-in and second-factor HTTP responses directly. At the end of the successful passkey scenario write only its case identifier to the evidence artifact. Require the complete deployment check and merge its case with the two passing PostgreSQL test shards.

## Consequences

The report includes packaged WebAuthn evidence without retaining browser credentials, cookies or HTTP response bodies.
