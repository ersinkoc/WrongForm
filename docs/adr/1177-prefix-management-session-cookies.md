# ADR 1177 — Prefix management session cookies

Status: Accepted

## Context

Management cookies already use Secure and a host-only scope. Browser-enforced host prefixes protect the cookie names as well as their attributes. Existing signed-in users must be able to finish their current sessions.

## Decision

Issue `__Host-wf_session` and `__Host-wf_csrf` with `Secure`, `Path=/`, `SameSite=Lax` and no Domain attribute. The session cookie also uses `HttpOnly`. Issuance expires the two previous cookie names. Sign-out expires all four names.

When a prefixed session cookie is present, accept only a unique prefixed session cookie and check only the prefixed CSRF cookie on writes. A duplicate, empty or unverified prefixed session never falls back to the legacy session. A request without a prefixed session may still present its existing legacy pair and is subject to the same stored session, MFA, lifetime and CSRF checks. The browser SDK prefers the prefixed CSRF name.

## Consequences

Replace the API replicas together when upgrading from a version that only reads the legacy names. Reload open management tabs after deployment to pick up the compatible client. Existing session credentials expire within the 168-hour absolute lifetime. Remove the legacy reader after supported deployments have passed the transition window. A rollback to a legacy-only version requires reauthentication for prefixed sessions.
