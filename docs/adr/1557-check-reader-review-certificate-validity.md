# ADR 1557 — Check certificate validity at the Reader review time

Status: Accepted

## Context

The Reader procedure requires an operator to review the candidate while the
synthetic certificates are valid. The review verifier currently checks the
recorded time against package generation alone.

## Decision

Read the two signer certificates and the timestamp authority certificate
from the verified candidate package. Require the recorded review time to
fall within all three certificate validity intervals. An unreadable
certificate invalidates the Reader record. An observation outside a
certificate validity interval fails the Reader check.

## Consequences

The automatic PDF package check remains available without a Reader record.
The release requires observations made in Acrobat Reader and the existing
integrity, trust, and appearance checks.
