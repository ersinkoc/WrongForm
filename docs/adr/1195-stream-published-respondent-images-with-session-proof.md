# ADR 1195 — Stream published images with the respondent session proof

Status: Accepted

## Context

The form runtime uses a bearer credential to obtain an image URL, then follows that address in a second request. The address carries a signature for the local file endpoint or the storage adapter.

## Decision

The SDK explicitly requests streaming with `X-WF-Media-Transport: stream` on the existing respondent media endpoint. The server verifies the live session, organization scope, pinned publication or assigned theme, clean file state and recorded storage driver before streaming the image. Only the supported raster types without a content-encryption envelope are streamed by this endpoint. Use the existing private file response policy and range support.

Continue returning the original signed-link representation when the header is absent. The SDK can still read that representation from an older server without forwarding the respondent credential to the file address. This policy concerns images presented by the respondent runtime.

## Consequences

Current clients load images in one authenticated request without an HTTP address containing a storage grant. Previously supported link clients and storage adapters remain usable.
