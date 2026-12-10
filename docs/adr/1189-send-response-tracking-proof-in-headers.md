# ADR 1189 — Send response tracking proof in HTTP headers

Status: Accepted

## Context

The respondent receipt and three email flows place tracking credentials in page paths. The browser then repeats the credential in the tracking API path, including during recovery.

## Decision

Create tracking links as `/s/status#<credential>`. The same-origin page serves a generic document. The browser sends the credential in the Bearer header of the fixed status API and sends only the locator in the Bearer header of the fixed renewal API. Keep the durable receipt, expiring email, and legacy authorization rules in ADR 1136.

Retain the existing page and API routes for saved bookmarks and clients. The updated browser uses header transport from either page route. The new route takes two path segments so it preserves single-segment form aliases on verified domains.

## Consequences

New tracking credentials stay out of HTTP request addresses. The browser fragment and any message containing it carry a credential. Legacy paths remain compatible.
