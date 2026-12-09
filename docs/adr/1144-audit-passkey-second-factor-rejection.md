# ADR 1144 — Audit rejected passkey second factors

Status: Accepted

## Context

Successful passkey second factors already enter the installation audit chain. A rejected assertion for a matched challenge and pending session also needs a record.

## Decision

If a passkey verifier rejects an assertion for a claimed challenge and a verified pending session, roll back the verification transaction. Record `auth.mfa.failed` in a separate identity transaction with the account and session identifiers, `stage: verification` and `method: passkey`. Keep the existing challenge and session checks. The record carries no credential ID, proof, challenge value or key material.

## Consequences

The original denial and retry behavior remain in effect. Successful verification still consumes the challenge, rotates the token and writes `auth.mfa.verified`.
