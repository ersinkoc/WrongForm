# ADR 1158 — Verify static directory refusals

Status: Accepted

## Context

The packaged server serves the administration and respondent bundles as individually addressed assets. Bundled Caddy proxies requests to the same server. The release checks need to verify that the asset prefixes cannot be browsed as directories.

## Decision

In the packaged browser flow, retrieve actual JavaScript entry points from the sign-in and published form documents, then request their parent paths with and without a trailing slash. Check the plugin bundle prefix too. Include the same directory requests in the HTTPS proxy smoke.

## Consequences

The tests confirm that asset delivery works while directory requests receive HTTP 404. Operators must apply the same policy to any separate web server or object store that serves a deployed installation.
