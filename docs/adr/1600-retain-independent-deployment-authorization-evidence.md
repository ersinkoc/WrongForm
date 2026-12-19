# ADR 1600 — Retain independent deployment authorization evidence

Status: Accepted

## Context

CI run 50416145296 passed the packaged WebAuthn check. A parallel SMTP
browser failure prevented the job from uploading the WebAuthn result or
combining it with the other authorization evidence.

## Decision

Upload the WebAuthn case only after its complete deployment smoke passes.
Start evidence aggregation when both deployment artifacts were uploaded
and the other evidence jobs passed, even if a separate deployment check
failed. Require the complete deployment job and evidence checks for CI
and candidate acceptance.

## Consequences

The report remains available for diagnosis after an independent failure.
A failed WebAuthn smoke cannot contribute its case, even if its temporary
report was already written. Cancelled runs do not aggregate evidence.
