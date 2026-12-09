# ADR 1166 — Run workbook compatibility in a dedicated CI job

Status: Accepted

## Context

Source checks shared a 15-minute timeout with LibreOffice installation and workbook testing. The [S3 commit CI run](https://github.com/ersinkoc/WrongForm/actions/runs/48419925072) was cancelled during package installation after the earlier source steps passed.

## Decision

Move LibreOffice installation and the existing workbook test to a dedicated required job with its own 15-minute budget. Keep it in the final `verify` result.

## Consequences

The jobs may run concurrently. Workbook compatibility retains the same runner, tool installation and test command.
