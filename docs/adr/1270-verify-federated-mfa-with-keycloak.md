# ADR 1270 — Verify federated MFA with Keycloak

Status: Accepted

## Context

WrongForm treats federation as primary authentication. Existing browser
tests verify federation and local TOTP independently.

## Decision

Run real Keycloak OIDC and SAML browser suites in CI. For OIDC, SAML ACS
and SAML portal sign-in, enroll TOTP through a local account session, require it
for the organization and verify the resulting management session in
Chromium. Verify that pending sessions cannot read the account profile
or the protected organization route. Use an allowed local TOTP code,
then verify cookie rotation and the original organization scope.

## Consequences

The application policy stays the same across these entry points.
The tests use synthetic accounts and a local instance of Keycloak.
