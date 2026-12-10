# ADR 1180 — Secure federated browser proof cookie names

Status: Accepted

## Context

OIDC and SAML browser proofs use short-lived cookies scoped to provider-specific callbacks. Browsers can require Secure for a cookie by enforcing a reserved name prefix.

## Decision

Issue `__Secure-wf_oidc`, `__Secure-wf_saml` and `__Secure-wf_saml_portal`. Keep their exact callback paths, existing SameSite attributes, Secure and HttpOnly. A new proof or a completing callback expires the previous cookie name on the same path.

When the secure-prefixed name is present, accept only one cookie under that name. While deploying the new names, an already-issued proof under the old name may complete under the existing single-use and expiry checks if the preferred name is absent.

## Consequences

The callback cookies retain a provider-specific Path. Roll out the new API readers and writers together. Management sessions and the email confirmation cookie retain their host-prefixed names.
