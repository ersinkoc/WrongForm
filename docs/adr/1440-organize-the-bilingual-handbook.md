# ADR 1440 — Organize the bilingual handbook

Status: Accepted

## Context

The docs app opens on the component gallery. Product onboarding and operations information live in repository documents apart from the generated references.

## Decision

Use the docs home for bilingual product guides. Give each guide and subsection a stable identifier shared by its English and Turkish versions. Index the active language, validate authored local links during preparation and use live links to the API reference, SDK reference and gallery. Retain the former gallery section fragments at their original entry point.

## Consequences

Users can find setup and daily administration instructions from one index. The published reference artifacts and gallery keep independent pages. Detailed source documents remain available through repository links.
