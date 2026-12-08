# ADR 0992 — Verify a staged tenant snapshot before routing

Status: Accepted

## Context

Each offline copy verifies a group of tables. A complete move also needs to detect missing groups, mismatched data and newly installed plugin tables before opening the dedicated database to live traffic.

## Decision

`verify-copy --offline` compares all tenant-owned relations from both verified catalogs under repeatable-read snapshots. Stream sorted SHA-256 digests of canonical row representations, scoped to the selected organization. Include plugin relations and technical key tables. Project user references to the identifier-only representation that the target stores.

## Consequences

An operator can verify the entire staged copy without writing data or logging row contents. A missing, extra or changed row fails the check. Custom plugin tables require platform read access. The command identifies an unreadable relation and stops. Source and target writers remain stopped throughout verification.
