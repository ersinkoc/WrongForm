# ADR 1582 — Verify runtime pools share the database

Status: Accepted

## Context

The application and platform pools validate PostgreSQL role attributes and
compare database names. Different clusters can have the same database name.
Server startup verifies physical identity against the installation connection.
Some commands open runtime pools without an installation connection.

## Decision

Reuse the transaction advisory lock identity check at runtime pool startup
when both roles are configured. Check the role attributes first. Reject a
split configuration before returning the pools and close opened connections.

## Consequences

Commands and applications use the same startup check even with different
connection addresses. A read replica retains its separate topology and WAL
position checks. No schema or extra role grant is needed. [PostgreSQL advisory lock scope](https://www.postgresql.org/docs/19/view-pg-locks.html)
