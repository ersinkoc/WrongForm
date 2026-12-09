# ADR 1134 — Separate emailed task access from the task deadline

Status: Accepted

## Context

An emailed correction link lets its holder read the assigned response and change eligible fields. An emailed external approval link identifies the assignee by possession and can reveal the publication's selected summary or save a decision. Both links authorize access on the strength of an out-of-band email and fall under ASVS 5.0.0 V6.5.5.

## Decision

Keep the existing task deadlines. An email authorization lasts up to ten minutes, bounded by the current task deadline. Keep a separate durable locator for the open task. It can only request a fresh proof at the verified correction address or the original approval assignee address. The request returns a generic acknowledgement and uses per-IP, per-task and per-recipient limits. A preview or GET has no delivery or decision side effect.

Current correction and external approval URLs become recovery locators at upgrade. The correct recipient can request a new proof through them. Respondent edit links handed directly to the submitting browser retain their existing contract.

The delivery worker issues or reuses the active proof when it sends mail. The stored proof digest and deadline are checked against the database clock after the task is locked. A correction proof can be exchanged once for an editing credential with the same or earlier deadline. An approval proof can authorize one successful decision with the existing origin and task checks. Write the successful action and record proof consumption atomically. Apply identical rules in shared and assigned databases.

## Consequences

Users can return throughout the existing task window and request another link. Locator possession alone grants the generic recovery screen. The short proof grants the existing scoped operation while it is valid.
