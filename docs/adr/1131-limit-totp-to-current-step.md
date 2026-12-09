# ADR 1131 — Limit authenticator codes to the current step

Status: Accepted

## Context

Authenticator verification accepted the current 30-second step and both adjacent steps. ASVS 5.0.0 V6.5.5 limits time-based codes to 30 seconds.

## Decision

Use the current PostgreSQL clock step after acquiring the session and account locks. Apply the same decision to enrollment, second-factor verification and removal. Preserve the recorded counter and atomic updates that prevent reuse.

## Consequences

Existing authenticator enrollments and recovery codes remain valid. Devices with inaccurate clocks may need automatic time synchronization. Users can wait for the next code or use an unused recovery code when signing in.
