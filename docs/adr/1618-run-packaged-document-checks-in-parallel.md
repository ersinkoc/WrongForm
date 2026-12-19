# ADR 1618 — Run packaged document checks in parallel

Status: Accepted

## Context

The Compose deployment job runs a series of independent browser and
deployment checks before it builds the renderer, checks the signed
archive, and measures the packaged document journeys. This stretches
the release candidate feedback loop and delays authorization evidence.

## Decision

Run the signed archive rehearsal and its packaged PDF checks in one
dedicated job. Load the same verified CI application and PostgreSQL
images. Build one renderer image and use it for the archive, PDF timing,
localization and signing checks. Keep the existing artifact contracts.
Require this job in the aggregated CI result. The authorization evidence
job continues to depend on the Compose inputs it uses.

## Consequences

Document checks can start as soon as the images are available. They
use a separate runner and its own image imports. A failed document
check still prevents candidate acceptance.
