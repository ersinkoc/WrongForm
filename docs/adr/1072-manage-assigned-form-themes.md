# ADR 1072 — Manage form themes on the assigned database

Status: Accepted

## Context

A published form uses the theme and private images stored beside its content. Theme settings and media writes must use that same database after reassignment.

## Decision

Use the assigned database for theme records, images, idempotency records, and theme events. Check the actor, active workspace, enabled upload hooks, and installation URL on primary. Form settings list and select themes from the form's database. Use the existing private file service to open signed image links.

## Consequences

The form editor, theme editor, and respondent page see the same saved theme. Existing CSS validation, image ownership, quarantine, and archive rules remain in effect.
