# ADR 1232 — Verify default form collaboration permissions

Status: Accepted

## Context

Access links, comment threads and form images share the workspace boundary.
The built-in roles have different read and write permissions for these routes.

## Decision

Exercise the normal HTTP routes with the five built-in roles in two PostgreSQL
organizations. Owners, admins and editors manage links, write comments and
upload form images. All five roles can read comments and stream images for
forms they can read. Verify isolation of form, comment, link and image records.

## Consequences

The report records the covered routes. Link listing omits issued tokens.
The fixtures use local images and create personal links without sending email.
