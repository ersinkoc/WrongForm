# ADR 1181 — Minimize saved preview scenario values

Status: Accepted

## Context

Named test scenarios can contain real values and are shared between the form editor and PDF design views on the same browser. Their current schema identifies sensitive fields and generated values.

## Decision

Project values through the current draft schema on save and on load. Keep values from reachable schema fields, including fields nested inside repeat rows, and omit sensitive fields, calculated fields and attachment references. A key that has been removed from the current schema is outside the projection. The form engine computes derived values when the test loads.

Apply the same projection to the editor, form print preview, PDF layout designer and overlay preview. Older records are projected at read time. Reading a record leaves its stored bytes intact.

## Consequences

Named synthetic scenarios remain available after reload. Existing browser records and sensitive information entered in ordinary fields remain separate storage concerns. Scenario storage still belongs to the current tenant, user and form.
