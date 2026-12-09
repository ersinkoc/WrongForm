# ADR 1140 — Verify fresh provider authentication

Status: Accepted

## Context

A federation callback can establish a new WrongForm session using an identity provider's existing browser session. The time of the callback alone cannot establish that the account holder authenticated again.

## Decision

An explicit OIDC reauthentication request uses `max_age=0` and `prompt=login`. Verify the ID token and require its signed `auth_time` to fall within the request window. [OpenID Connect Core §3.1.2.1](https://openid.net/specs/openid-connect-core-1_0.html#AuthRequest)

An explicit SAML reauthentication request uses `ForceAuthn`. Verify the response and assertion, and require a single signed `AuthnStatement` with `AuthnInstant` within the request window. [SAML Core §2.7.2 and §3.4.1](https://docs.oasis-open.org/security/saml/v2.0/saml-core-2.0-os.pdf)

Use the server-stored request start and a five-minute deadline. Allow whole-second precision at the lower bound. Return the authenticated timestamp only for the explicit, verified request.

## Consequences

The host can bind verified recency to the corresponding account, provider and session. Ordinary federation sign-in and portal confirmation keep their existing contracts.
