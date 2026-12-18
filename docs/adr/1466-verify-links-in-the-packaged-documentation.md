# ADR 1466 — Verify links in the packaged documentation

Status: Accepted

## Context

The docs build validates authored guide links and produces the reference catalogs. React renders the destination for each reference fragment, and the production test currently follows a sample of links.

## Decision

Serve the production site under a path prefix in the existing Chromium test. Follow rendered local fragments in both languages and verify the site navigation and downloadable assets. Require a rendered link for each packaged HTTP operation, SDK export and WFX function. Verify links to repository sources against the checkout.

## Consequences

CI catches missing generated routes and anchors, local assets served as fallback HTML, and repository paths that no longer resolve. The check uses the exact OpenAPI contract packaged in the same CI job.
