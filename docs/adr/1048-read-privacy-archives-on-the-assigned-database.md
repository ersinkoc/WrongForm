# ADR 1048 — Read privacy archives on the assigned database

Status: Accepted

## Context

A privacy archive retains its request and private file metadata when an organization stages a dedicated database. Current membership and protected response permissions remain on the primary.

## Decision

Use the assigned request and file for both signing and streaming. Check current primary authorization for every workspace with protected answers. Keep the existing signature, expiry, range, and private storage rules.

## Consequences

An existing link observes current permissions and the assigned archive’s lifecycle. Expired assigned metadata prevents download even when the primary retains older rows.
