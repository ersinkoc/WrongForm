# ADR 1230 — Verify default federation and directory permissions

Status: Accepted

## Context

Federated sign-in and directory provisioning have HTTP coverage with
selected permission grants. The Phase 7 gate also needs the default roles.

## Decision

Exercise OIDC, SAML and SCIM management routes with all five default roles
in two PostgreSQL organizations. Only owners among those roles can manage
providers and provisioning. Verify isolation of provider IDs, directory
groups, role mappings and credentials. Use the local SAML certificate fixture.

## Consequences

The report records the covered routes. List and detail responses preserve
secret redaction. An idempotent revocation leaves a foreign credential active.
