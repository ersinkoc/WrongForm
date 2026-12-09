# ADR 1116 — Verify runtime package metadata

Status: Accepted

## Context

The application and renderer images use multi-stage builds. Their runtime directories should carry the installed application and compiled assets.

## Decision

Check the installed runtime directory of each image during its Compose smoke test. Reject Git, Mercurial, and Subversion metadata anywhere in the packaged directory.

## Consequences

The check inspects the runtime filesystem that will ship with the image. It uses the same Node runtime as the application and renderer.
