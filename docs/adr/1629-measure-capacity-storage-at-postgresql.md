# ADR 1629 — Measure capacity storage at PostgreSQL

Status: Accepted

## Context

The Docker capacity rehearsal checks the Docker data root. A volume can
reside on a separate filesystem, where the database may exhaust space
while the monitored filesystem still has room.

## Decision

Measure the mounted PostgreSQL volume from inside the rehearsal container.
Use the same measurement for the batch reserve and the remaining-size
forecast. Fail the rehearsal if the probe fails or returns invalid data.
Keep the explicit storage path for operators who supply one and the local
filesystem measurement for a rehearsal run directly on its database host.

## Consequences

The default Docker probe follows the filesystem that stores the test data.
The report format and capacity targets stay the same.
