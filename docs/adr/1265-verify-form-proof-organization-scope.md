# ADR 1265 — Verify form entry proof across organization domains

Status: Accepted

## Context

The public matrix gate retains an exception for form proof challenges
while the suite covers a single organization.

## Decision

Exercise public and bearer form links in two organizations with the same
form slug and distinct domains. Bearer links use the installation origin. Verify challenge issuance and session
creation against the correct organization and original publication.

## Consequences

The challenge route now requires its own CI matrix evidence. Proofs
rejected by another organization remain usable in their original scope.
