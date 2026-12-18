# ADR 1544 — Keep invitation confirmation bound to the current link

Status: Accepted

## Context

The invitation page receives its proof from the address fragment. A new
fragment can arrive in the same document while an earlier acceptance is
pending or after its confirmation has appeared.

## Decision

Use the current fragment for the confirmation view and clear the previous
view when a new proof arrives. Stop waiting for the earlier response on
navigation. Apply success and clear the address only for the proof the
visitor is still viewing. Keep the existing explicit confirmation and
single-use acceptance endpoint.

## Consequences

Each invitation opens its own confirmation. An earlier response leaves
the current invitation available for its own decision.
