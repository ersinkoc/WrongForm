# ADR 1165 — Declare UTF-8 for CSV exports

Status: Accepted

## Context

The built-in CSV exporter encodes strings as UTF-8. Its optional BOM is disabled by default, so the HTTP download needs an explicit character set. [RFC 4180 media type](https://www.rfc-editor.org/rfc/rfc4180.html#section-3)

## Decision

Record `text/csv; charset=utf-8` for new CSV exports. On the signed export download route, add the same charset for legacy CSV jobs whose stored media type is exactly `text/csv`.

## Consequences

The original UTF-8 bytes and their byte ranges are served with the declared encoding. Existing exports retain their stored metadata, and the same authorization and expiry checks apply.
