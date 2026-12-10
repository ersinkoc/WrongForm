# ADR 1267 — Verify independent federated organizations

Status: Accepted

## Context

The OIDC and SAML suites verify provider exchange, browser proof, and
session policy. Organization-specific discovery and session scope also
need evidence when two active organizations coexist.

## Decision

Exercise separate organization providers and identities in the signed OIDC
fixture, the real Keycloak SAML flow, and the SAML portal confirmation
fixture. Verify discovery, accepted claims, incompatible organization
requests, and independent sessions. Require the mapped OIDC and SAML
operation evidence in CI, including the dedicated Keycloak source.

## Consequences

Federated evidence covers both organizations and preserves the existing
provider-revision, reauthentication, and browser confirmation tests.
