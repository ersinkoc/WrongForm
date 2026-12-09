# ADR 1092 — Run private upload maintenance on assigned databases

Status: Accepted

## Context

The verified private file and respondent upload records move together to an assigned content database. Shared cleanup cannot act on retained source rows after the move.

## Decision

Register the two existing cleanup schedules on the current assigned worker. Use primary placement and target ownership to authorize each assigned mutation. Shared work checks current placement before touching private objects. Keep the existing storage, completion, age, reference and retry conditions from ADR 0342.

## Consequences

The completed staging retry remains available when private storage is configured. Orphan cleanup remains opt-in. The immediate post-upload cleanup continues through the normal content route.
