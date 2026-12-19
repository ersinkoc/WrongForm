# ADR 1608 — Require SAML document navigation

Status: Accepted

## Context

SAML identity providers submit their responses through a browser form.
WrongForm's portal approval is also an explicit submit from a document.

## Decision

Apply the shared Fetch Metadata check to the ACS, portal response, and
portal confirmation POSTs. If metadata is present, require a top-level
document navigation before reading login state or approval proof. Keep
the existing origin check on the confirmation POST. Allow cross-site
document posts from the identity provider.

## Consequences

Clients that omit Fetch Metadata still require the existing signature,
one-time state and browser proof checks. Portal approval continues to
require the explicit same-browser confirmation.

[Fetch Metadata specification](https://www.w3.org/TR/fetch-metadata/)
