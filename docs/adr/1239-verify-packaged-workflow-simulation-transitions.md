# ADR 1239 — Verify packaged workflow simulation transitions

Status: Accepted

## Context

A packaged Chromium run failed during the published workflow simulation.
Its summary reported several browser actions as one step, obscuring the failure.

## Decision

Confirm that the history dialog closes and that the browser selects the fixture
response before submitting. Wait for each simulation response and verify the
virtual transition from waiting to completed. Retain the visible timeline and
the check that no live run was created. Report each stage using fixed text.

## Consequences

The smoke check distinguishes dialog, selection, transport, timeline and live
history failures while preserving the existing redaction of browser traces.
