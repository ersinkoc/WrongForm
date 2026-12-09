# ADR 1063 — Render PDFs on assigned databases

Status: Accepted

## Context

A queued document belongs to the same database as its response and template. Installation identity, active providers and verification locations remain primary.

## Decision

Run the document worker on the assigned queue. Check and lock primary placement during preparation, publication and failure handling. Read identity, permissions and providers on the primary database. Store the archive, status and follow-up events on the content database.

## Consequences

The document can be rendered by the database that owns its source. Stale jobs cannot publish after reassignment. A retry reuses its reserved verification code.
