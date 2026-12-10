# ADR 1226 — Run packaged browser checks concurrently

Status: Accepted

## Context

The deployment job builds the application for its first smoke check. The later SMTP and WebAuthn checks start separate installations using that image. A representative hosted run spent 272 seconds and 93 seconds on those two sequential steps, including their cached builds.

## Decision

Keep the first fresh-install smoke check and its timer. Start the SMTP and WebAuthn checks concurrently in distinct Compose projects with the image already built by the job. The explicit image-reuse option requires an existing image. Wait for both checks and retain each log. Publish the WebAuthn case output as before.

## Consequences

The SMTP and WebAuthn fixtures can overlap without sharing PostgreSQL, volumes or browser state. Either failure still fails deployment verification.
