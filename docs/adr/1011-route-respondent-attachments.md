# ADR 1011 — Route respondent attachments and media

Status: Accepted

## Context

A respondent session and the file metadata it owns can reside on a dedicated database while the bytes stay in configured private storage.

## Decision

Use the assigned database for upload reservation, offsets, completion, attachment removal, file grants, and published media references. Validate the session and selected field before accessing private storage. Use the primary for the installation address and keys when streaming an existing protected file. Dedicated protected uploads require a verified bridge for the primary key version before they can be finalized.

## Consequences

Ordinary uploads can resume and complete on the assigned database. Completed staging is removed by the existing verified-copy rule. A signed stream checks current file metadata on the assigned database.
