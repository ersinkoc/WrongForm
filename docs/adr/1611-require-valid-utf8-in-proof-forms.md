# ADR 1611 — Require valid UTF-8 in proof forms

Status: Accepted

## Context

Email sign-in and SAML returns use URL-encoded POST bodies. So do
respondent draft continuation and the response editor. The existing
reader can substitute characters for malformed UTF-8.

## Decision

Read bounded proof form bodies as strict UTF-8. Decode each form field
name and value once, preserving field order and repetitions. Reject
malformed percent escapes or UTF-8 with `400 http.invalid_form` before
the route uses the proof. Keep media type, origin, proof, and size checks.

## Consequences

Normal browser-generated forms keep their encoding and duplicate-field
semantics. The problem response does not include any form input.

[URL-encoded form parsing](https://url.spec.whatwg.org/#urlencoded-parsing)
