# ADR 1511 — Preserve iOS simulator timeouts after signal refusal

Status: Accepted

## Context

The Intel iOS runner finished simulator boot, then timed out opening the
window. The timeout wrapper received EPERM when signalling the spawned group
and threw, replacing the timeout status with a Node exception.

## Decision

Keep the stage timeout exit status. If the spawned group cannot be signalled
because it is inaccessible or gone, signal only the directly spawned command.
Close its output pipes and release its process handle at the deadline so that
inherited output handles cannot extend the wait.

## Consequences

The shell keeps its existing simulator cleanup and Safari success criteria.
The host cannot be asked to signal a system process outside the spawned group
or the directly spawned command.
