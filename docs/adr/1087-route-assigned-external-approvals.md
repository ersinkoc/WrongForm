# ADR 1087 — Route assigned external approvals

Status: Accepted

## Context

An external approval link identifies one task. New tasks on an assigned database have no primary task row.

## Decision

Reserve a separate routing digest on the primary when delivering an assigned task email. Resolve earlier links using their retained task rows. Recheck the token, current assignment, workspace, task and workflow state before rendering or accepting a decision. Send via primary mail settings and write the decision and workflow input on the content target.

## Consequences

The existing token format, request origin and short-lived POST proof stay intact. The primary routing record carries only a digest and tenant ID. Open and submitted decisions remain confined to the same current assigned task.
