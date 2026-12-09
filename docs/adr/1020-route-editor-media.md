# ADR 1020 — Route editor media to the assigned database

Status: Accepted

## Context

Form publishing and public media reads already use the assigned database. The editor also needs to upload and preview images there.

## Decision

Store and list the workspace image metadata through the form's assigned database. Keep permission checks, workspace availability, and installation addresses on the primary. Keep creation replay and file events with the metadata.

## Consequences

Editor previews and published forms use the same private file record. Existing image validation and workspace boundaries apply after a move.
