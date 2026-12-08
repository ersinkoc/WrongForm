# ADR 0991 — Stage organization recipient references without accounts

Status: Accepted

## Context

AI threads, in-app notifications and workflow email digests belong to an organization and refer to user accounts. The primary database owns accounts, membership and authentication. The dedicated database needs the organization and user identifier to preserve these relationships during staging.

## Decision

Use an organization-scoped user reference for each of the three record types. The shared database maintains references backed by its existing user records and preserves their deletion constraints. The offline copy writes only the organization and referenced user identifier on the reserved target. Accept these references only from the platform copy transaction after checking target ownership and staging state. Normal application writes still require a local canonical account during this phase.

## Consequences

Account details, memberships and preferences stay on the primary. The target retains thread ownership and notification and digest recipients. Those references confer no membership, sign-in or delivery authority.
