# ADR 1125 — Verify primary-host HSTS inheritance

Status: Accepted

## Context

The server already sends one-year host-level HSTS for an HTTPS installation. ASVS Level 2 also calls for inheritance to subdomains. A deployment can share its domain tree with services that still use HTTP.

## Decision

Provide an explicit opt-in for the bundled Caddy proxy. For HTTPS requests to the configured primary hostname, replace the upstream HSTS value with a single one-year HSTS header that includes subdomains. Enable the option only when the installation operator has verified HTTPS on every affected hostname.

The required deployment job tests both settings with Caddy's local CA and the packaged application.

## Consequences

The primary hostname can supply the Level 2 policy at the public edge. Other proxy configurations must supply and verify the corresponding policy for the hostnames they operate.
