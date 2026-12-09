# ADR 1170 — Require valid UTF-8 in JSON requests

Status: Accepted

## Context

The shared JSON reader replaces invalid UTF-8 bytes with the replacement character. An otherwise valid JSON string can reach a core or plugin handler with changed text.

## Decision

Decode JSON requests as UTF-8 and return the existing `400 http.invalid_json` problem for invalid encoding. Decode streamed chunks as a single byte sequence, keep existing byte limits and retain support for an initial UTF-8 BOM.

## Consequences

Core and schema-based plugin JSON handlers receive text decoded without substitutions. Raw request readers keep their own decoding policies.
