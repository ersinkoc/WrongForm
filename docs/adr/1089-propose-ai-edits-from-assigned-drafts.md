# ADR 1089 — Propose AI edits from assigned drafts

Status: Accepted

## Context

The latest form draft can be on a dedicated database while provider configuration and workspace permissions remain on the primary.

## Decision

Read the current draft from the content target for suggestions, reviews, translations, layout proposals and chat without saved history. Read permissions, enabled plugins, the glossary and the PDF designer from the primary. Recheck placement and draft revision before returning a proposal.

## Consequences

The editor keeps its existing streaming and proposal formats. A stale draft or moved assignment cannot return an applicable proposal from the previous context.
