# ADR 1487 — Bind OIDC ID tokens to the configured client

Status: Accepted

## Context

WrongForm configures one client ID for each organization provider. The
provider settings expose a trusted endpoint list and a single token audience.

## Decision

After library validation, accept the ID token audience as the client ID
string or a one-element array containing it. If the authorized party
(`azp`) is present, require the same client ID. Apply this check before
returning a provider identity to the login handler.

## Consequences

Providers must issue ID tokens intended solely for the configured WrongForm
client. Configure audiences for other services on their own tokens.
[OpenID Connect Core validation](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation)
