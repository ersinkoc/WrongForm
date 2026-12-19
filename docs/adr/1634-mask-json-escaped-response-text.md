# ADR 1634 — Mask JSON-escaped response text

Status: Accepted

## Context

The response guard recognizes literal copies of marked answers in other
request fields. A message can already contain serialized JSON, where quotes,
backslashes or line breaks have a different spelling from the answer.

## Decision

Register the escaped spelling produced by JSON serialization alongside
each marked string. Compare both spellings as literal text. When a message
is a valid JSON object or array, match inside its quoted strings and keep
the JSON separators. Keep the serialized spelling for tokens in those
strings so restoration preserves structured text.

## Consequences

The guard masks copied answers in plain messages and already serialized
JSON before either provider receives the request. The aliases and tokens
share the existing request-local lifetime.
