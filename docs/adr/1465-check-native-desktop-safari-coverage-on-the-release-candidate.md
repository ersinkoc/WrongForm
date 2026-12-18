# ADR 1465 — Check native desktop Safari coverage on the release candidate

Status: Accepted

## Context

The ARM64 and Intel runner images can ship the same Safari major version. Both packaged application journeys can pass while the pair covers only one supported version.

## Decision

Main CI runs and requires both packaged Safari journeys. Each report identifies the tested commit, workflow run, browser version, architecture and stored response result. The release checker downloads the pair from the candidate’s latest main push CI run and requires two consecutive native Safari major versions. A missing, invalid or mismatched report blocks the release decision.

## Consequences

The main CI result reflects application regressions on the available runners. Release evidence records the two-version coverage independently. The existing native iOS baseline and other release requirements continue to apply.
