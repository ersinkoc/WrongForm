# ADR 1563 — Rehearse tenant PDF signing in the packaged installation

Status: Accepted

## Context

The local signer proofs cover PDF bytes, the worker and the settings
dialog. Candidate CI also needs to check that the packaged application
connects those parts with the tenant vault and production renderer.

## Decision

Extend the packaged PDF rehearsal using its existing installation,
application image and renderer image. Upload a synthetic PKCS#12
credential from Chromium, reject an expired replacement and request
a signed PDF using a published template. Inspect the downloaded PDF
with Poppler and confirm it was signed by the original certificate.

## Consequences

Record the upload results and signed PDF digest in the packaged PDF
report. The candidate verifier requires the proof for commits that
include this task. The rehearsal keeps synthetic private material out
of uploaded artifacts and runs after the latency measurements.
