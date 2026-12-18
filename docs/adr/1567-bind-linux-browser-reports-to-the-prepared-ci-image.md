# ADR 1567 — Bind Linux browser reports to the prepared CI image

Status: Accepted

## Context

The Compose and browser jobs can identify the same loaded image by
different Docker digests. Both jobs already verify their transport archive.

## Decision

Record the verified archive checksum, prepared image ID, local image ID,
revision and CI run in the packaged PDF and Linux browser reports. When
a report includes this record, require matching records from all three
reports for that candidate and run. Each record must identify the local
image measured by its report. Reports produced before this change use
exact image ID equality.

## Consequences

The release review can compare results across Docker image stores. The
signed archive, accessibility and localization reports still refer to the
images measured on the Compose runner.
