# ADR 1194 — Send receipt PDF grants in headers

Status: Accepted

## Context

The post-submission PDF requires a current respondent Bearer credential and a file-specific signature. The signed query string puts the second credential in the download request address.

## Decision

The SDK requests header transport with `X-WF-Receipt-Transport: header`. A ready response preserves the existing shape and carries the grant in the relative address fragment. The SDK validates the receipt path, extracts the expiry and signature, and sends them as `exp=…&sig=…` in `X-WF-Receipt-Grant` on the fixed download path.

Keep the legacy query transport for older clients and servers. Reject mixed and duplicate grant fields. Maintain the existing lifetime, purpose, attachment disposition, range handling and live checks on the session, tenant, workspace, response and file.

## Consequences

New receipt downloads omit the grant from HTTP addresses. This change covers the post-submission receipt PDF.
