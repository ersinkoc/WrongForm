# ADR 1133 — Separate draft recovery from email authorization

Status: Accepted

## Context

An emailed draft link can open a saved draft in a fresh browser and issue a new respondent session credential. It authorizes access to draft contents and is in scope for the ten-minute out-of-band lifetime in ASVS 5.0.0 V6.5.5. The draft itself can remain available for the form's configured retention period.

## Decision

A continuation authorization is valid once, for up to ten minutes and within the respondent session lifetime. The emailed path contains an opaque locator and an independent proof separated by a period. After authorization expires, the public refresh endpoint accepts only the locator and sends a new proof to the recorded recipient. Preserve delayed cross-browser recovery by letting the emailed URL lead to an explicit request for a fresh continuation authorization after the original one expires. The durable URL can locate the recovery request and trigger delivery to the original encrypted recipient. It cannot authorize draft access, reveal the recipient, choose a new recipient, or rotate the session. Keep the existing delivery provider and rate-limit recovery by IP, session and recipient. Opening or previewing a link has no side effects.

## Consequences

The saved draft and its retention period continue independently from each authorization. The recovery recipient is encrypted and tied to the respondent session. Existing links have no recorded recipient or issuance time. The original form session can request a new link for those drafts after upgrade. Apply the same rules in shared and assigned databases. The recipient follows the existing respondent session lifecycle and the encryption key remains referenced while the recipient is recoverable.
