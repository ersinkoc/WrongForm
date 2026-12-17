# ADR 1410 — Verify signature time stamps before embedding them

Status: Accepted

## Context

A PAdES signature can carry an RFC 3161 token bound to the signature value. The local signer already produces that value and assembles its CMS attributes.

## Decision

Generate a SHA-256 imprint of the encoded signature value and a fresh random nonce. Accept a successful response only when the token is bound to the request, carries the pinned TSA signer certificate and uses a valid critical time-stamping certificate purpose. Verify the SHA-2 digest, certificate reference and CMS signature with Web Crypto before embedding the token as an unsigned attribute.

## Consequences

Offline fixtures exercise the complete timestamped PDF assembly using a generated TSA certificate. A separate endpoint configuration decision covers production transport and trust provisioning.

[RFC 3161 signature time stamps](https://www.rfc-editor.org/rfc/rfc3161.html#appendix-A) · [RFC 5816 certificate identifiers](https://www.rfc-editor.org/rfc/rfc5816.html)
