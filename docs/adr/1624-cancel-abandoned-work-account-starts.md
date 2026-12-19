# ADR 1624 — Cancel abandoned work account starts

Status: Accepted

## Context

Starting an OIDC or SAML sign-in is asynchronous. A user can edit the
organization code or leave the provider screen before the response arrives.
That response can still send the browser to the previous provider.

## Decision

Bind the start request to the current provider picker and its destination.
Abort the client request when the picker is removed or its destination
changes. Ignore any later response from that request. A fresh selection
starts its own request and can navigate to the returned provider URL.

## Consequences

An abandoned response cannot replace the user's current screen. An already
created server proof expires under the existing authentication policy.
