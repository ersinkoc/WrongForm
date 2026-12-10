# ADR 1237 — Verify default draft PDF permissions

Status: Accepted

## Context

Viewing a saved draft and authoring its PDF layout require different permissions.

## Decision

Verify the draft PDF routes with five default roles in two PostgreSQL organizations.
Check that the template picker shows each role's eligible templates and that PDF
uploads, inspection, rasterization, element discovery and unsaved design previews
require document management. Check the form and organization scope of uploaded files.

## Consequences

The OpenAPI evidence records the draft PDF operations alongside published document tests.
