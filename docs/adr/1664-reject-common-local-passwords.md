# ADR 1664 — Reject common local passwords

Status: Accepted

## Context

ADR 0951 left out a password catalogue. ASVS 6.2.4 requires new passwords to be checked against at least the 3,000 most common ones that satisfy the length policy. The project owner approved this requirement for 1.0 in ADR 1663.

## Decision

Bundle truncated SHA-256 digests derived from a pinned, MIT-licensed SecLists list. Include the 3,000 most common entries at every minimum length from 8 to 16 characters. Check installation setup, password change and recovery after the context comparison in ADR 1490, with the same normalization. Return `validation.password_common` on refusal. Store no plain entries, because leaked passwords can contain personal data.

`tooling/security/build-common-passwords.ts` rebuilds the data and verifies the source checksum.

## Consequences

The check needs no network request. Existing passwords continue to authenticate. Organizations with a minimum above 16 characters receive the listed entries that are long enough, without a guarantee of 3,000. The breach catalogue in ASVS 6.2.12 stays open. This decision replaces the catalogue exclusion in ADR 0951 for common passwords only.
