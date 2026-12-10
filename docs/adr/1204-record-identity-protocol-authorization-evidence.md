# ADR 1204 — Record identity protocol authorization evidence

Status: Accepted

## Context

Several identity routes verify protocol credentials in their own handlers. The operation-level report needs evidence for these checks alongside evidence for the shared HTTP adapter.

## Decision

Map the existing setup, session, password, MFA, federation, invitation and SCIM integration cases to the operations they exercise. Add a live SCIM schema collection assertion for both an ordinary management session and a valid directory credential. Keep the scenarios narrow enough to distinguish protocol configuration, discovery and credential checks.

## Consequences

Handler-owned identity and directory flows contribute explicit evidence to the release report. Operations with no matched test retain their empty evidence list.
