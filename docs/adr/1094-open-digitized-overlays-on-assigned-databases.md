# ADR 1094 — Open digitized overlays on the assigned database

Status: Accepted

## Context

An applied digitization job and its private PDF belong to the same content placement as the form draft.

## Decision

Read the located draft, job and PDF from the current content database. Resolve workspace access and the overlay provider on the primary. Keep revision fencing, the single-copy transaction and the existing private file scan policy.

## Consequences

The existing editor opens a private overlay for the owner of the source job. The overlay and its scan event remain on the same content database.
