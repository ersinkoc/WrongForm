# ADR 1539 — Make packaged tracking read failures actionable

Status: Accepted

## Context

The SMTP browser smoke in GitHub run 50286662752 stopped while reading
the public tracking status of a completed purchase workflow. The log
identifies the step but omits the HTTP result and transport category.
The smoke check handles private receipt credentials as Bearer proofs.

## Decision

Keep the real public tracking assertion. Give its read-only request a
bounded timeout and one Playwright retry for a connection reset. Report
only the purchase fixture case and a fixed diagnostic for transport,
HTTP status, or response format. Preserve the existing generic browser
smoke error for other interactions.

## Consequences

The workflow check still fails on an unexpected response or persistent
transport error. Its diagnostic omits credentials, response bodies
and raw exceptions. Workflow mutations retain single-attempt requests.
