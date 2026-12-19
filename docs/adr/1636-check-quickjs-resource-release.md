# ADR 1636 — Check QuickJS resource release

Status: Accepted

## Context

QuickJS uses explicit WebAssembly runtime, context and value lifetimes.
Existing guest tests check result isolation and interruption. ASVS
1.4.3 also requires evidence that per-call resources are released.

## Decision

Run the production evaluator and script checker against the library's
debug WASM module in a Node test. Check the liveness of every runtime
and context created by the adapter, then run the library's allocation
assertion after success, invalid scripts, invalid results, exceptions
and interruption.
Keep the release WASM guest tests in Node and Chromium.

## Consequences

The debug WASM module is loaded only by tests. The published module
test checks guest lifetimes. Native leak sanitizer coverage requires a
separate instrumented build.
