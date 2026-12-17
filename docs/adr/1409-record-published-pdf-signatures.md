# ADR 1409 — Record published PDF signatures

Status: Accepted

## Context

The public verification page can identify a stored document by its verification code and compare a local PDF digest. The document worker also knows when its signing provider has successfully produced the bytes being published.

## Decision

Store the UTC signing record as `signed.recordedAt` in the generated document's existing publication transaction. Set it for the output of a successful signing operation. Return this value as the optional `signatureRecordedAt` in the verification response and display it as the installation's recorded signing time. Keep public file comparison based on the stored digest.

## Consequences

Only successfully published signatures have a recorded signing time. The public response adds this time to the existing document details. Revocation determines the document status shown alongside the signing record.
