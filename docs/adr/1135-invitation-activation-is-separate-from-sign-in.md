# ADR 1135 — Keep invitation activation separate from sign-in

Status: Accepted

## Context

The ASVS 5.0.0 V6.5.5 review identified an emailed organization invitation with a 48-hour deadline.

## Decision

Treat invitation acceptance as membership activation for the account already selected by the inviter. Authentication runs separately. The acceptance endpoint issues no session or authentication cookie and cannot select another account. The invited account signs in using an enabled authentication method before accessing the organization.

## Consequences

The 48-hour invitation deadline governs membership activation. The authentication lifetime requirements apply to the separate sign-in flow. The PostgreSQL acceptance test verifies that activation adds no session and anonymous access remains unauthorized.
