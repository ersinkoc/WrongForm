# ADR 1564 — Explain unavailable document signing identities

Status: Accepted

## Context

After a local signing certificate expires, the PDF job retries and the
requester receives the same message as for a transient rendering failure.
An organization manager needs to check the signing certificate before a
new document can be generated.

## Decision

A signing provider may report an unusable credential with
`SigningIdentityUnavailableError`. The worker marks the job failed with
the fixed `signing_identity_unavailable` reason and skips automatic
retry for that error. The authenticated requester's existing status
endpoint returns the reason. The inbox presents localized recovery text.

## Consequences

No PDF is made available for the failed job. The requester can create a
new job after the organization replaces its credential. Historical failed
jobs retain the generic status message. Other errors follow the existing
retry policy. Credential data and provider error details stay private.
