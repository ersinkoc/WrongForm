# ADR 1552 — Match bundled SVG response encoding

Status: Accepted

## Context

The static loader uses its extension-to-media-type table for browser assets. The table labels every SVG as UTF-8. A bundled SVG can instead contain a different XML encoding declaration or byte order mark.

## Decision

Declare UTF-8 for an SVG only when its bytes are valid UTF-8 and its XML declaration permits it. Otherwise serve the original bytes with the SVG media type and leave encoding detection to the XML reader, as described in [RFC 7303](https://www.rfc-editor.org/rfc/rfc7303.html#section-3.1).

## Consequences

Both application asset routes use the same policy for GET and HEAD. The loader continues to accept the existing file extensions. File bytes and cache validators remain stable.
