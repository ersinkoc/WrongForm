# ADR 1615 — Verify the PDF pipeline before readiness

Status: Accepted

## Context

A Chromium process can launch while document rendering or Poppler fails.
The renderer can then enter service routing and accept jobs it cannot finish.

## Decision

Before listening, render a fixed synthetic page through the ordinary
offline Chromium pipeline, then rasterize it with Poppler. Require one
PNG page at reduced dimensions. The check has a ten-second budget and
does not touch tenant data or contact external services.

On failure, exit unsuccessfully, close Chromium and log a fixed stage
name that distinguishes sandbox launch, PDF rendering and rasterization.

## Consequences

Each process checks both document capabilities once before serving traffic.
Health probes continue to check availability without rendering documents.
