# ADR 1037 — Reassign workflow tasks at their source

Status: Accepted

## Context

The task inbox reads tasks from the assigned database. The current directory of eligible organization members and their workspace permissions is kept on the primary database.

## Decision

Read and lock the task and run in the assigned content transaction. Check the original assignee or manager and proposed recipient in the primary workspace and membership data. Use the existing checks for open tasks, expiry, action links, and duplicate recipients.

## Consequences

Reassignment and its event commit together. The former holder loses access as soon as the transfer completes, and repeated transfers to the same holder leave one event.
