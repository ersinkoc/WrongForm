# ADR 1053 — Bind editor test listeners to ephemeral ports

Status: Accepted

## Context

The hosted editor test selected a temporary port, released it, and bound a server later. Another socket could claim the port between selection and startup.

## Decision

Bind the API listener and Vite's Node listener to port zero. Read the actual addresses after listening and save the browser-facing address as the fixture's installation URL. Keep the existing browser scenarios and timeouts.

## Consequences

Concurrent browser tests use their own bound ports. The WebSocket origin and absolute form links still match the address Playwright opens.
