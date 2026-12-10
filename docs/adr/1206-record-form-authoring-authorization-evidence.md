# ADR 1206 — Record form authoring authorization evidence

Status: Accepted

## Context

Form authoring combines workspace permissions, organization-scoped libraries, read and write authority, and private member data. Several HTTP integration tests already exercise these decisions.

## Decision

Map draft, publication, version history, comments, saved inbox views, builder AI and PDF authoring scenarios to the requests they exercise. Add a denied history read for a restricted form and compare direct saved-view reads by the owner and another member.

## Consequences

The release report records operation-level evidence for these boundaries. Tests for shared and assigned document storage retain separate case identifiers.
