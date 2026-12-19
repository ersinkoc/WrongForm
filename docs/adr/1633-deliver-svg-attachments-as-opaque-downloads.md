# ADR 1633 — Deliver SVG attachments as opaque downloads

Status: Accepted

## Context

General upload fields can accept SVG as a file attachment. Private file
responses restrict inline previews, while storage providers can also issue
delegated download links with their own response headers.

## Decision

Route new download links for SVG attachments through the application.
Identify those attachments by stored media type or SVG filename suffix,
including earlier records. Serve their bytes as `application/octet-stream`
with attachment disposition and the usual private file policy.

## Consequences

The original attachment remains available to authorized users. Stored
media type, file hashes and permitted raster previews retain their meaning.
Provider links issued earlier expire on their original schedule.
