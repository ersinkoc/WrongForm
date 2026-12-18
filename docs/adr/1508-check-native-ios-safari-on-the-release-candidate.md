# ADR 1508 — Check native iOS Safari on the release candidate

Status: Accepted

## Context

The browser matrix requires iOS Safari 16. The candidate report checks desktop
Safari, while the separate iPhone workflow already publishes journey evidence.

## Decision

Bind a successful native iOS journey report to its main-branch commit and
workflow run. For each candidate, check its latest iOS workflow attempt and
require an iOS 16.0 Safari journey with a mobile viewport, a browser PDF drop
and one persisted response.

## Consequences

Candidate checks report missing, pending, failed and invalid iPhone evidence
separately. The existing iOS browser journey and desktop criteria stay in place.
