# ADR 1052 — Verify copied documents on the assigned database

Status: Accepted

## Context

A printed verification code can outlive a tenant move. The source copy retains the code's tenant association, while the assigned database holds the document's current validity.

## Decision

Use the primary code lookup and organization identity. Read the matching document, response, form, and logo on the verified assigned database. Apply the same placement to the digest comparison and signed logo request.

## Consequences

Existing printed codes report the current document status after placement changes. A retained primary document cannot authorize verification when the assigned document is missing or its source response is unavailable.
