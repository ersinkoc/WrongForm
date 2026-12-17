# ADR 1368 — Store respondent analytics in tenant content

Status: Accepted

## Context

The analytics policy needs the session's published version and privacy signals. Analytics writes must follow the same database assignment as the session.

## Decision

Expose a bounded Bearer-authenticated events endpoint when the first-party analytics plugin is loaded. Filter using its shared published-form policy. Honor `Sec-GPC: 1` and `DNT: 1`. Accept a submit event only when its session already has a stored response for the same publication. Telemetry leaves session expiry unchanged.

The host passes the verified identity and admitted events to a fixed SQL function owned by the plugin. The function runs as the tenant-scoped caller. It stores typed metadata in a monthly partitioned table with enforced RLS. The migration creates nearby UTC month partitions and a default partition. Include these rows in the established tenant content copy and verification.

## Consequences

The endpoint does not expose SQL to the plugin or accept tenant, form, or session credentials in the event body. Browser delivery on page exit can use authenticated keepalive fetch. Ongoing partition maintenance, aggregate jobs, and retention follow in P8-T01.
