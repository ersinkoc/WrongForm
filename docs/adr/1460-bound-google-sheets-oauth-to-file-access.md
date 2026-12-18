# ADR 1460 — Limit Google Sheets OAuth to file access

Status: Accepted

## Context

The Sheets integration needs offline access to a selected spreadsheet. Authorizing an entire Google account would grant access beyond the form's configured target.

## Decision

Use the Google web-server authorization code grant with S256 PKCE, offline access and the single `drive.file` scope. Derive a fixed callback from the installation HTTPS origin. Exchange and refresh tokens only at Google's fixed HTTPS token endpoint. Reject authorization responses that omit the required grant or include additional scopes.

Check file access with a field-masked request for spreadsheet and grid tab metadata. Keep worksheet cells out of that read. The connection manager owns single-use tenant and session binding and persists refresh credentials in the organization's secret store.

## Consequences

The provider adapter runs without external credentials in automated tests. Completing the connection still requires the organization authorization routes, deployment configuration and a file grant.

[Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) · [Sheets OAuth scopes](https://developers.google.com/workspace/sheets/api/scopes)
