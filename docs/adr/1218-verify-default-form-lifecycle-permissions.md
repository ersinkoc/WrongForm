# ADR 1218 — Verify default form lifecycle permissions

Status: Accepted

## Context

Form creation, duplication, publication, restore and archiving each require scoped authority. Draft read and write tests alone do not verify those operations across the default roles.

## Decision

Exercise a disposable form lifecycle for each authorized role in both organizations. Verify read-only roles cannot create, publish, restore or archive, and verify that a restore changes the draft revision while the latest published version remains current.

## Consequences

The release evidence includes concrete role and organization results for the tested lifecycle operations.
