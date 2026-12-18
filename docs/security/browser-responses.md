# Browser response boundaries

## Origin and rendering

The installation hosts the admin application and can host public forms. A verified custom hostname can serve published forms for one organization. Management routes on that hostname redirect to the installation. Full separation between the management and respondent applications depends on the deployed hostnames. [Custom hostname routing](../adr/0410-domain-runtime-routing.md)

The browser clients use same-origin API requests. The shared response policy removes CORS permission headers from built-in and plugin responses. Management writes with cookies also require the session-bound CSRF token. A public form can be embedded through its published `frame-ancestors` policy. [Browser API contract](../specs/07-api.md) · [CORS response policy](../adr/1159-own-browser-cors-policy.md)

The OIDC and Google Sheets OAuth callbacks reject HEAD. Requests carrying Fetch Metadata require top-level document navigation before the server consumes sign-in, reauthentication or consent state. Clients that omit Fetch Metadata still undergo the applicable proof checks. [OIDC callback policy](../adr/1491-require-oidc-callback-navigation-context.md) · [Google Sheets callback policy](../adr/1492-require-sheets-consent-navigation-context.md)

JSON API responses use a JSON media type and `nosniff`. HTML documents use a nonce-based Content Security Policy. The application serves private files with a sandbox policy and refuses framing. Files outside the allowed preview types use attachment disposition. General uploads with an unrecognized format are served as opaque downloads. An operator-provided storage driver that returns its own signed browser URLs is responsible for equivalent response controls. [HTTP policy tests](../../apps/server/src/http/security.test.ts) · [File response implementation](../../apps/server/src/services/files/private-file-response.ts) · [File upload policy](file-uploads.md)

The HTTP adapter sets `no-store` on APIs, private file routes, authenticated handlers and cookie-setting responses. For every `no-store` response it also removes targeted CDN directives, `Surrogate-Control`, `X-Accel-Expires` and `Expires`. Public assets keep their own cache and ETag policy. [Cache policy](../adr/1182-own-api-response-cache-policy.md) · [Targeted cache directives](../adr/1274-ignore-targeted-cache-headers-on-private-responses.md) · [Packaged response tests](../../apps/admin/test/e2e/http-policy.e2e.ts)

The administration and respondent static loaders serve only the listed script, stylesheet, WebAssembly, image and font formats. Both HTTP routes return 404 for source maps, TypeScript, diagnostics and logs present in the browser build directory. Operators serving browser files outside the packaged server need to enforce the same file policy. [Static file policy](../adr/1186-limit-packaged-browser-static-file-types.md) · [HTTP regression](../../apps/server/src/http/admin-spa.test.ts)

## Public form embeds

The loader binds messages to the current iframe window and the configured form origin. It parses strict resize, page, close and submission messages before applying their effects. Rebuilding the embed removes the previous frame’s listener. The sender targets the validated parent origin. The loader inserts its labels and titles as text. [Embed design](../adr/0407-public-form-embed.md) · [Browser message tests](../../packages/embed/src/browser.browser.test.ts) · [Runtime sender](../../apps/runtime/src/embed-events.ts)

The public receipt renders the published message title and body as text. [Receipt browser test](../../apps/runtime/src/submission-receipt.browser.test.tsx)

## Deployment and release evidence

The editor uses WSS when the installation page is served over HTTPS. The packaged Caddy smoke verifies the certificate and joins a seeded draft over WSS, with both the default private Compose upstream and certificate-verified HTTPS upstreams. Its cleartext listener refuses the upgrade. The development loopback endpoint supports plain WebSockets. Production deployments with an independently configured proxy need their own transport verification. [Realtime transport](../../packages/builder-core/src/client/transport-ws.ts) · [Caddy deployment smoke](../../deploy/caddy/smoke-hsts.sh)

New management sessions use `__Host-wf_session` and `__Host-wf_csrf`. The server still accepts the legacy pair for existing sessions within their absolute lifetime. New sign-ins expire the legacy pair, and sign-out expires both pairs. Upgrade all API replicas together when coming from a version that only reads the legacy names. Reload open management tabs after deployment to pick up the updated client. [Management session migration](../adr/1177-prefix-management-session-cookies.md)

A shared-host installation remains open for application hostname isolation. Automatic form confirmations accept the canonical installation origin, the verified organization origin serving the submission, and explicitly configured external HTTPS origins. The server applies the current policy to stored redirects when returning a replayed receipt. [Confirmation redirect policy](../adr/1178-allowlist-public-confirmation-redirects.md) · [HTTP and replay evidence](../../packages/postgres/src/respondent-submit-http.integration.test.ts)

The Compose deployment job runs ZAP passive rules against eight fixed anonymous responses from a fresh installation. The plan checks expected HTTP statuses. The report verifier checks the fixture origin, eight observed endpoints, GET coverage and alert severity. CI uploads the raw JSON as `wrongform-zap-passive`, including low and informational alerts. [Passive plan](../../deploy/security/zap-passive.yaml) · [Baseline decision](../adr/1199-scan-packaged-http-responses-passively.md) · [Report validation](../adr/1275-verify-passive-baseline-report.md)

Run the same check locally with an existing application image or let Compose build its default image.

```sh
WRONGFORM_ZAP_REPORT_DIR=/tmp/wrongform-zap deploy/smoke.sh --security-baseline
```

Verify a downloaded report with `node tooling/security/passive-baseline-report.ts PATH_TO_REPORT`.
