# ADR 1005 — Route respondent email continuation

Status: Accepted

## Context

An email continuation link must find a dedicated session without embedding organization or session details in its public URL. Existing emailed links may still point to a session copied during an offline move.

## Decision

Keep the public resume token format. The primary stores a domain-separated digest in the session locator for a dedicated link. The assigned database verifies its own token digest and expiry and performs the single-use exchange. Legacy locators use retained source rows for placement and verify the proof again on the active target. Presentation and draft data come from the target. Installation URL, plugin availability, and protected keys come from the primary.

## Consequences

Merely opening a link keeps the token unused. Successful confirmation replaces the bearer and invalidates the resume token. Failed delivery invalidates only its matching proof. The primary locator cannot be presented as a resume credential.
