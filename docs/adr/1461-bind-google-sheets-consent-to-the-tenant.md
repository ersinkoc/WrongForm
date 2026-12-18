# ADR 1461 — Bind Google Sheets consent to the tenant session

Durum: Kabul edildi

## Bağlam

ADR 1460 limits the provider grant to files authorized for the OAuth application. WrongForm must associate that grant with the organization manager who initiated the request.

## Karar

An HTTPS installation can opt in by supplying its own Google OAuth client. Each organization has one five-minute pending attempt bound to the manager, browser proof, session, target file, and client configuration. The encrypted PKCE verifier is authenticated against the tenant and state digest. The callback consumes the attempt before contacting Google, then rechecks permissions and attempt identity before saving the grant.

Store the refresh credential and target file in the existing tenant secret store. Tab discovery refreshes the grant on demand and returns grid metadata. Save rotated credentials conditionally against the original connection.

The server’s integration service uses the SDK-based Google OAuth transport through its public package entry point. The package does not participate in the installed plugin lifecycle at this stage.

## Sonuçlar

An interrupted or superseded attempt leaves the established connection intact. There is one bounded state row per tenant. The OAuth flow can be exercised with a local provider fixture.
