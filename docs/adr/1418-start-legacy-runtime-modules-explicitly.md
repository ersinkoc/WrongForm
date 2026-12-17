# ADR 1418 — Start legacy respondent modules explicitly

Status: Accepted

## Context

An iOS 16.0 run loaded the compatibility script but never requested the respondent entry. A previous native run passed before the compatibility script was optimized.

## Decision

Use the shim's explicit import map and import APIs after its script loads. Preserve the generated SHA-256 map, same-origin fetch, redirect rejection and CSP nonce. Strip whitespace and shorten local identifiers in the compatibility script without syntax compression. A failed or stalled startup shows a localized reload action while a pending successful load can still finish.

## Consequences

Native runners record the last startup stage without capturing form content or raw errors. The full iOS journey, integrity rejection and the existing runtime budgets remain required.
