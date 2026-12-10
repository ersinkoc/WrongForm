# ADR 1192 — Keep draft continuation proofs outside HTTP addresses

Status: Accepted

## Context

The emailed draft proof is part of the old document path. The continuation document needs the original publication's plugin map and conditional WebAssembly policy. Link previews must leave the authorization available to the respondent.

## Decision

Send new and renewed email links with the locator and proof in the fragment on `/r/review`. Show a neutral confirmation in the browser's language. On explicit confirmation, send the proof in a same-origin form POST to `/r/continue`. Use the same origin and body checks as the response editor. Limit document preparation to 30 requests per IP per ten minutes in a bucket separate from redemption.

Validate the proof before rendering the original publication's document and permitting its scripts. The first-party client reads the validated proof for this load and calls the existing JSON exchange once. The existing exchange atomically rotates the session and consumes the proof. A recoverable expired or consumed link receives a neutral page with only its locator, and renewal still requires explicit action and delivers only to the recorded address.

## Consequences

New document requests omit both the locator and proof from the HTTP address. Previously issued links and JSON API contracts still work. The initial confirmation uses the browser language and the continued form uses the saved session language. A browser refresh during the POST navigation may ask to resubmit the form.
