# ADR 1128 — Cap management session lifetime

Status: Accepted

## Context

The management inactivity timeout slides after activity. An active session can therefore remain usable indefinitely. A fixed deadline reduces the period in which a retained credential can be used without renewed authentication.

## Decision

Cap management sessions at 168 hours from the stored creation time. Keep the configured sliding inactivity timeout within that deadline. Verify the deadline in session use, second-factor operations and session listings. Rotation during second-factor verification keeps the original creation time.

## Consequences

Active users normally retain a full workday under the default 12-hour inactivity timeout. Sessions require a fresh sign-in at least once per week. The deadline applies to existing rows from their stored creation time, without a migration. Shorter organization policies still apply.
