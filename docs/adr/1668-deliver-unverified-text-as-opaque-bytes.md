# ADR 1668 — Deliver unverified text as opaque bytes

Status: Accepted

## Context

Files with an unrecognized signature keep the media type declared by the uploader. Downloads repeated that type, so an attachment could be described as `text/html` or `text/plain` without a character set. ASVS 4.1.1 requires the type to match the content and text types to name a character set. The encoding of uploaded text is unknown.

## Decision

Private downloads describe `text/*` and XML files without a stated character set as `application/octet-stream` attachments. New links for them use the signed application address, as ADR 1633 does for SVG. The stored type, the file name and the bytes stay unchanged. Generated CSV files name UTF-8 and keep their type.

## Consequences

Browsers save these files under their original names. Object storage no longer serves them directly, so their bytes pass through the application.
