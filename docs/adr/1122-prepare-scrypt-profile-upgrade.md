# ADR 1122 — Prepare the scrypt profile upgrade

Status: Accepted

## Context

Stored local credentials use scrypt v1. In a rolling upgrade, a new credential format must be readable by the nodes serving requests and by the supported rollback version.

## Decision

Add read support for scrypt v2 with N=32768, r=8 and p=3. Keep v1 at p=1. Use the existing salt and key lengths and canonical base64url encoding for both profiles. Keep writing v1 in the reader rollout. Activate v2 writes in a subsequent upgrade whose rollback baseline can read v2.

## Consequences

The installed password provider can authenticate both stored formats. Existing local credentials and password writes remain compatible while the reader rolls out.
