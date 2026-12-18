# ADR 1478 — Assemble the release documentation and plugin directory

Status: Accepted

## Context

The release checklist requires public documentation and a compatibility matrix. The two static sites are built and tested in separate GitHub workflows.

## Decision

Assemble the documentation from the candidate's main CI run and the verified directory from the matching compatibility run. Preserve both builds under relative routes and provide a landing page. Record the site files' digests and both source runs in the bundle manifest. Retain the bundle as an Actions artifact for review.

## Consequences

The same static bundle can be previewed under a path prefix and published after release acceptance. Assembling it does not change the public site.
