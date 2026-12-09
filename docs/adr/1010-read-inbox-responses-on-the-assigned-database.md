# ADR 1010 — Read inbox responses on the assigned database

Status: Accepted

## Context

New responses and their history are written to the assigned database. The organization inbox must open those responses with its existing permissions.

## Decision

Read the inbox page, publication, response, attachments, and timeline on the assigned database. Resolve organization membership, workspace state, plugin availability, and response keys on the primary. Append the sensitive-read audit entry to the primary chain before returning decrypted values. Preserve read-replica fallback for shared inboxes.

## Consequences

The inbox shows current responses on the assigned database. The primary audit chain records each authorized sensitive read.
