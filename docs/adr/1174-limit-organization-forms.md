# ADR 1174 — Limit organization forms at creation

Status: Accepted

## Context

Organization plans define a form limit, but the form creation and duplication routes have no admission check and organization settings have no usage count.

## Decision

Count forms with no deletion timestamp across every workspace in the active content database. Form versions do not take additional slots. The existing soft-delete operation releases the slot when it commits.

Serialize form admission for the organization with a transaction advisory lock in its active database. Read plan limits from the installation database and count live forms in the content transaction before insertion. An omitted or null limit is unlimited. At a finite ceiling, new creation and duplication return `402 quota.forms`. An existing idempotent result or previously applied digitization is returned without allocating another slot. Demo seeding respects the same limit and leaves the sample absent if the organization already uses an assigned database.

## Consequences

The usage route reports the same live-form count. Lowering a plan limit leaves existing forms usable. No counter migration or data duplication is required.
