# ADR 1623 — Keep sign-in options available during discovery

Status: Accepted

## Context

An unavailable local discovery request hides the link between organization and
platform sign-in. Organization sign-in also waits for both OIDC and SAML
discovery before offering either set of providers.

## Decision

Keep the destination switch and organization work-account entry available
throughout local discovery. Load OIDC and SAML independently. Show every
discovered provider immediately and retry only failed discovery requests.
Report that no work account is available only after both requests return no
providers. Treat the existing SAML route-not-found response as an empty result.

## Consequences

An operator can still choose an available path after a discovery failure.
The provider selection, destination, and server-side sign-in requirements
continue to apply.
