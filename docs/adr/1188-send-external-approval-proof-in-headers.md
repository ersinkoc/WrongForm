# ADR 1188 — Send external approval proof in HTTP headers

Status: Accepted

## Context

An external approval email puts a short-lived authorization in the page path. Opening the page and reading or submitting the decision can send the authorization through infrastructure that records request addresses.

## Decision

Send new email links as `/a/review?d=<decision>#<authorization>`. The document endpoint serves a generic shell. The browser sends the authorization only in the Bearer header of fixed approval API URLs, and sends the locator in the Bearer header when requesting a new link. The existing authorization digest, task scope, expiry, decision validation and same-origin submission proof apply to both transports.

Keep the previous page and API paths available for existing links and clients under the same validity rules. The updated browser uses header transport even when it opens a legacy email link.

## Consequences

New approval proofs are absent from HTTP request addresses. The email and browser fragment still carry a credential. Legacy paths remain compatible and other URL capabilities require separate changes.
