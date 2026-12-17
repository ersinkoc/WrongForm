# ADR 1356 — Verify native contact input before advancing

Status: Accepted

## Context

The [iOS 16.0 retry](https://github.com/ersinkoc/WrongForm/actions/runs/49970107736/job/154037926240) opened the published form and stopped after two attempts to enter the test email. The screenshot showed empty name and email controls. The name used a single unchecked send, and the email used an immediate value read without explicit focus. [Form diagnostic](https://github.com/ersinkoc/WrongForm/actions/runs/49970107736/artifacts/17079429678)

## Decision

Use focused, exact-value-checked native entry for the name and email before advancing the contact journey. Keep a whole-string first attempt for the name and the existing device-specific email typing order. The iPhone uses the existing bounded observation, fallback and length-only diagnostics.

## Consequences

The journey detects a missing name at the field where it occurs. Name and email must both match before the journey starts email verification.
