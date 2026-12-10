# ADR 1250 — Verify SCIM directory boundaries

Status: Accepted

## Context

The SCIM API uses a directory credential with organization scope. Its
discovery and resource routes do their own authentication.

## Decision

Verify all 17 directory operations with two live test credentials and
management sessions for the five default roles in both organizations. Check
independent creation and lists, foreign record and member references, and
expiration of access after credential revocation.

## Consequences

The operation report records dedicated directory evidence independently
from the organization settings routes used to administer credentials.
