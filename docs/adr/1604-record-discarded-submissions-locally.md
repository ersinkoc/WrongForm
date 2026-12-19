# ADR 1604 — Record discarded submissions locally

Status: Accepted

## Context

Some respondent requests receive a normal confirmation when the submission
guard discards their response. An HTTP refusal logger cannot observe these
decisions. Installations can run with telemetry disabled.

## Decision

Record a warning at the point that the submission guard discards a response.
Use the existing local operational writer and include only the generated
request ID and static operation ID. Keep the existing guard response,
storage behavior and optional metric. If the writer fails, finish the request
using the same guard response.

## Consequences

An operator can correlate the event with the request without exporting
participant data, identifiers or the guard's decision inputs.
