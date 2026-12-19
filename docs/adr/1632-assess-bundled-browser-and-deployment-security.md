# ADR 1632 — Assess bundled browser and deployment security

Status: Accepted

## Context

The ASVS release inventory has pending decisions for browser technologies,
HTTP message boundaries, public certificates and internal service controls.
The packaged tests describe the bundled topology. Public certificate and
operator-configured proxy evidence also depends on the deployed topology.

## Decision

Assess the packaged components using their configuration and existing tests.
Record the browser technology evidence and the applicability of client
certificate authentication. Track deployment checks and service credential,
egress and secret-management gaps explicitly. Document a public hostname
verification that uses public trust roots and fails on certificate errors.
