# ADR 1372 — Show published form analytics

Status: Accepted

## Context

The analytics worker stores closed UTC day totals. Form editors and reviewers need access to those totals within their existing workspace permissions while partition and retention work continues.

## Decision

Expose the funnel and field reports through the existing form authorization and tenant content reader. Use inclusive UTC day ranges, defaulting to the previous 30 completed days and limited to 366 completed days. Filter by publication number. Read daily totals through indexes keyed by tenant, form and day. Display the most recent contributing publication label for a field or page across versions.

The form details page links authorized users to analytics. The screen presents funnel counts, a daily series, publication comparisons, device and language splits, and page and field statistics.

## Consequences

The screen reflects the last completed rollup. Access decisions use the primary tenant authority. The report reads neither individual interaction records nor submitted answers.
