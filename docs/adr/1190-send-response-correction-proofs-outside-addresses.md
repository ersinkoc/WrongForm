# ADR 1190 — Keep response correction proofs out of HTTP addresses

Status: Accepted

## Context

An emailed correction proof currently appears in the document and exchange request paths. The subsequent editor proof also appears in document and API paths. The editor document needs the original publication's plugin map and its existing conditional WebAssembly policy.

## Decision

Send new correction emails with a fragment on `/e/review`. The neutral page exchanges a proof only on explicit action. The browser sends the email proof, editor proof and recovery locator in Bearer headers on fixed API routes.

After exchange, the browser opens the editor with a same-origin form POST to `/e/editor`. Under the no-referrer policy, an opaque Origin requires browser Fetch Metadata confirming the request came from the same origin. The server validates the editor proof before producing the publication-specific document. It allows WebAssembly only under the existing published-script rule. The document passes the validated editor proof to the first-party client for that load. The POST opens the editor without saving an edit.

Keep the previous page and API paths for saved links and clients. Recovery still sends only to the original verified recipient. Ordinary receipt edit links keep their existing document path.

## Consequences

New emailed corrections omit both proofs from HTTP addresses. Browser refresh of the POST document may require confirming form resubmission. The existing editor retry loads the current revision through the API.
