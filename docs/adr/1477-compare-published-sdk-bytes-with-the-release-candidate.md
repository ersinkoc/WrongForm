# ADR 1477 — Compare published SDK bytes with the release candidate

Status: Accepted

## Context

Candidate CI retains tested SDK archives. Finding the expected version in npm does not establish that it contains the same bytes.

## Decision

Verify the candidate archives and manifest before contacting the public npm registry. Read each exact version, require its expected package identity and archive URL, and compare the downloaded bytes with both npm's SHA-512 integrity and the candidate SHA-256. Report a result for each package. A partial release or a divergent archive fails verification.

## Consequences

Operators can attach the JSON report to the published release checklist. The verifier uses unauthenticated reads and has no publishing capability.
