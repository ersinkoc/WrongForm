# ADR 1340 — Publish the iOS fixture through HTTPS

Status: Accepted

## Context

Two iOS 16.0 jobs reached the Chromium setup stage and timed out before opening a SafariDriver session. One showed the login loading state. The other signed in and showed the editor loading state. The iPhone acceptance criteria cover the published respondent form. [Login timeout](https://github.com/ersinkoc/WrongForm/actions/runs/49888263271/job/153762093236) · [Editor timeout](https://github.com/ersinkoc/WrongForm/actions/runs/49895958273/job/153769182174)

## Decision

For the iPhone run, sign in the disposable organization member through the production HTTPS password endpoint, verify its secure session and CSRF cookies, select the organization through the session API, and publish the existing fixture through the authenticated form API. Keep the browser-based editor proof in the desktop runs.

## Consequences

The iPhone runner prepares the form without a separate Chromium installation. Native Safari still checks mobile layout, email verification, PDF upload, consent and one stored response. All fixture requests use the disposable loopback installation and its certificate.
