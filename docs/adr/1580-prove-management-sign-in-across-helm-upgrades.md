# ADR 1580 — Prove management sign-in across Helm upgrades

Status: Accepted

## Context

The Helm rehearsal uses an API key to publish and read a synthetic form. It
has no evidence that a user's existing session or password survives the rollout.

## Decision

Create a synthetic member with a password hash from the previous image. Sign
in and select the test organization before the rollout. After the old pods stop,
read the same form with that session, then sign in again and verify the same
organization and form. Record only the two outcomes in the report.

## Consequences

New candidates require both outcomes. Earlier reports retain their original
acceptance contract. The rehearsal uses a generated credential in its temporary
namespace and retains no credential or session value in the evidence.
