# ADR 1510 — Preserve email sign-in destinations

Status: Accepted

## Context

Email sign-in currently returns to an administration landing page. Users
renewing a session can lose the organization and page they were opening.

## Decision

Accept an optional same-origin administration return path within the selected
organization or platform area. Bind it to the single-use token in the database
and recheck it before redirecting. Exclude sign-in, setup and invitation pages.
Use a separate delivery job for requests carrying a path. Include the verified
path in the MFA continuation when required.

## Consequences

Existing requests, jobs and tokens retain their landing pages. A return path
does not select an organization or confer access. The regular administration
session and organization entry checks still apply.
