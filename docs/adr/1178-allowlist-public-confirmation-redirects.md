# ADR 1178 — Allowlist public form confirmation redirects

Status: Accepted

## Context

A published form can choose a confirmation destination from an expression evaluated with the accepted response. An installation needs to control automatic navigation from its respondent pages, including navigation returned in stored receipts.

## Decision

Allow root-relative paths on the canonical installation origin. Also accept absolute URLs on the canonical origin and on the verified organization origin serving the submission. Other destinations require an exact HTTPS origin in `security.confirmationRedirectOrigins`. Scheme, hostname and port must match. The list is empty by default. Configuration is installation-wide and carries origins without credentials, paths, query strings, fragments or wildcard names.

Disallowed destinations use the publication's default confirmation message, or the localized built-in message when the default is a redirect. Check stored redirect confirmations against the current policy on receipt replay. If an origin is no longer allowed, return the localized built-in message with the same submission ID and number.

## Consequences

Operators can approve existing external HTTPS destinations before upgrading and can withdraw them without republishing forms. Deploy the same configuration to all API replicas. Navigation occurs in the respondent's browser.
