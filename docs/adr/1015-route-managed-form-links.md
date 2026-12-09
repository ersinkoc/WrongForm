# ADR 1015 — Route managed form links to the assigned database

Status: Accepted

## Context

A link created for a form in a dedicated database must open that form without copying its token to the primary.

## Decision

Keep link records, limits, and events with the form. Look up token links on the primary by a separate digest derived from the stored token digest, then verify the original token digest in the assigned database. Resolve organization slugs and the installation URL on the primary. Keep first-issuance URL behavior for single and bulk requests. A replay can restore a missing routing record using the stored digest.

## Consequences

New and retained links use the same public routes. Changes and revocation take effect on the assigned database. A routing digest reveals no raw token or recipient data.
