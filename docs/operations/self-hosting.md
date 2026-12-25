# Self-hosting WrongForm

This guide covers the Docker Compose installation and the day-to-day operations of a self-hosted deployment. The [project README](../../README.md#get-started-with-docker-compose) walks through the first installation. For Kubernetes, use the [Helm chart guide](../../deploy/helm/wrongform/README.md).

## Installation and access

Run Compose commands from the repository root. Set `WRONGFORM_PORT` to change the local host port and `WRONGFORM_PUBLIC_URL` to set the initial external address. The setup wizard can save the public URL used by sign-in, invitation, and form links. Configure HTTPS on the reverse proxy before publishing forms.

The setup key and database credentials are generated into Docker volumes. Uploaded files use private storage, and PostgreSQL stays on the Compose network. Keep the volumes when upgrading or restarting the installation.

You can create the first platform administrator from a local password file using standard input.

```sh
docker compose -f deploy/docker-compose.yml exec -T app wrongform create-platform-admin \
  --database-url-file /var/lib/wrongform/installation-url \
  --email admin@example.test --name "Platform Administrator" \
  < /run/secrets/wrongform-admin-password
```

A fresh installation has no default account. Sign-in accepts pasted passwords and exposes standard autocomplete attributes for password managers. Local passwords stay valid as the account ages and can be changed from Account security. The password file is read by the shell running Docker Compose. The setup key expires when the first administrator is created. The default installation prompts the first platform administrator to enroll an authenticator. Scan the QR code or enter the displayed secret manually, confirm the six-digit code, and store the recovery codes securely. Use the current code displayed by your authenticator. If it is about to roll over, wait for the next code. If verification keeps failing, check that automatic time synchronization is enabled on the authenticator device and the server.

Management sessions expire after 12 hours of inactivity by default. Activity can extend that window up to seven days from the original sign-in. A full workday fits within the default inactivity window, and weekly reauthentication limits how long a retained credential can be used. The same deadline applies after second-factor verification and to sessions that were open before an upgrade. Shorter organization limits can require earlier reauthentication. [Session lifetime decision](../adr/1128-cap-management-session-lifetime.md)

An account can have multiple active management sessions. WrongForm applies the lifetime policy to each session and sets no concurrent-session ceiling. A new sign-in leaves the account's other sessions active. In Account security, a general session verified in the last ten minutes can end an individual session or sign out everywhere, including the current browser. Disabling the account revokes all its sessions. Reactivation requires a new sign-in. [Account session controls](../adr/1139-require-recent-authentication-to-close-account-sessions.md) · [Account disablement](../adr/1137-revoke-sessions-on-account-disable.md)

Configure identity provider browser sessions and upstream reauthentication in the OIDC or SAML provider. WrongForm has its own organization-scoped application session. Signing out of WrongForm terminates the current application session and leaves the provider session under the provider's control. When the application lifetime ends or the configured provider revision changes, the user must start a fresh provider sign-in flow. The provider may reuse its browser session according to its own policy. Local MFA still applies. [OIDC session policy](../adr/0821-tenant-bound-oidc-sessions.md) · [SAML session policy](../adr/0843-tenant-bound-saml-sessions.md)

In Account security, work-account session actions apply to the current account, organization, provider and provider revision. Recent local MFA or explicit provider verification authorizes the action for ten minutes. The provider must return its signed authentication timestamp when asked to verify the user again. [Provider reauthentication](../adr/1141-bind-federated-reauthentication-to-current-session.md)

For a separate deployment, build the CLI and supply the installation database URL as a file and the runtime settings as JSON or a TypeScript default export. Give the app and platform pools direct connections using their respective PostgreSQL roles. Supported environment variables can override configuration fields. [Configuration and roles](../../docs/specs/phases/phase-1-core.md#22-konfigürasyon) · [Architecture](../../docs/specs/01-architecture.md)

```sh
pnpm exec turbo run build --filter=@wrongform/cli
pnpm db:migrate --database-url-file /run/secrets/wrongform-installation-url
node tooling/wrongform-cli/dist/cli.js serve \
  --config-file /run/secrets/wrongform-config.json \
  --database-url-file /run/secrets/wrongform-installation-url \
  --admin-directory apps/admin/dist
```

Use `--directory <installation-directory>` with migration and serve commands when the installation has a separate plugin directory and `wrongform.plugins.lock.json`. Use `--mode=api` or `--mode=worker` to run a single process role. To enable browser setup outside Compose, supply `--setup-key-file` with a protected file containing 32 random bytes encoded as unpadded Base64URL.

### Install on a server

You need a `linux/amd64` server with Docker and the Compose plugin, a hostname whose DNS record points at the server, and inbound TCP ports 80 and 443. Clone the repository on the server and run the commands from its root.

1. Save the deployment settings in `deploy/.env`. Compose reads this file on every start, and Git ignores it. Replace the hostname in both lines.

   ```sh
   WRONGFORM_IMAGE=ghcr.io/ersinkoc/wrongform:1.0.0
   WRONGFORM_PUBLIC_URL=https://forms.example.org
   WRONGFORM_CADDY_SITE=forms.example.org
   WRONGFORM_CADDY_BIND=0.0.0.0
   ```

2. Start WrongForm with the bundled Caddy proxy, which requests the certificate.

   ```sh
   docker compose -f deploy/docker-compose.yml -f deploy/caddy/docker-compose.yml up -d --no-build --wait
   ```

3. Read the setup key and create the first administrator at `https://<hostname>/admin/`.

   ```sh
   docker compose -f deploy/docker-compose.yml -f deploy/caddy/docker-compose.yml \
     exec -T app cat /var/lib/wrongform/setup-key
   ```

4. Preserve client addresses, or all respondents share one rate limit. [Client addresses](../../apps/docs/content/deploy/custom-domains.md#preserve-client-addresses-for-rate-limits)
5. Configure [email](#email-sms-and-webhooks), and enable the [PDF renderer](#private-file-storage-and-pdf-rendering) if you generate documents. Set `WRONGFORM_RENDERER_IMAGE=ghcr.io/ersinkoc/wrongform-renderer:1.0.0` for the published renderer, and use `--no-build` with its command.
6. Schedule backups and rehearse a restore before you collect real responses. [Back up a Compose installation](#back-up-a-compose-installation)

The application, PostgreSQL, the renderer and Caddy restart after a crash or a server reboot when the Docker service starts at boot. A service that you stop yourself stays stopped. To deploy the exact image that was tested, use the digest attached to the [GitHub release](https://github.com/ersinkoc/WrongForm/releases) instead of the version tag.

### Serve public forms from their own hostname

Use one hostname for the management pages and another for the public forms, for example `https://manage.example.org` and `https://forms.example.net`. The browser then keeps the management cookies and storage apart from the pages that respondents open. Choose a different registered domain for the forms when you can.

1. Set the public URL to the management hostname.
2. In each organization's **Domains** settings, add and verify the form hostname.
3. Point the reverse proxy at the installation for both names. Follow the [custom domain guide](../../apps/docs/content/deploy/custom-domains.md) for Caddy, Nginx and Traefik.
4. Share form links with the form hostname, then check that its management address leads to the management hostname.

```sh
curl --silent --output /dev/null --write-out '%{http_code} %{redirect_url}\n' https://forms.example.net/admin/
```

The installation hostname keeps serving form links as well, so links that were shared earlier continue to work.

### Protect connections between machines

When every service runs on one machine, the Compose network keeps internal traffic on that host. When the application, worker, PostgreSQL, PDF renderer or reverse proxy run on different machines, encrypt each connection between them before the installation receives real data. This is a required step for such a deployment.

| Connection | Setting |
| --- | --- |
| Application and worker to PostgreSQL | [Verified PostgreSQL TLS](#require-verified-postgresql-tls) with `WRONGFORM_DATABASE_TLS_REQUIRED=true` |
| Worker to the PDF renderer | [Renderer HTTPS](#authenticate-the-pdf-renderer-over-https) |
| Reverse proxy to the application | [Encrypted upstream connections](../../apps/docs/content/deploy/custom-domains.md#encrypt-the-caddy-upstream-connections) |
| Application to SMTP, object storage and OTLP | `smtps://` or `https://` addresses |
| Worker to ClamAV | ClamAV's protocol has no TLS. Run it on the same machine as the worker or inside an encrypted private network such as WireGuard. |

Verify the PostgreSQL connections from the database. Every row for a WrongForm role must show `t`.

```sql
SELECT a.usename, a.client_addr, s.ssl, s.version
FROM pg_stat_activity a JOIN pg_stat_ssl s USING (pid)
WHERE a.usename LIKE 'wrongform%';
```

### Require verified PostgreSQL TLS

For deployments with a TLS-enabled PostgreSQL server, set `WRONGFORM_DATABASE_TLS_REQUIRED=true` on the API, worker and any WrongForm CLI used for migrations or maintenance. Every PostgreSQL URL used by those processes must include `sslmode=verify-full` and an absolute `sslrootcert` path to a mounted CA bundle. This covers the installation connection, application and platform pools, and any read replicas or assigned databases. The URL hostname must match the server certificate. For backup and restore, make the same CA file readable by the process running the PostgreSQL tools. [PostgreSQL certificate verification](https://www.postgresql.org/docs/current/libpq-ssl.html) · [Helm setup](../../deploy/helm/wrongform/README.md#require-verified-postgresql-tls)

Use the [network connections inventory](network-connections.md) to review required listeners and outbound destinations for the features you enable.

Use the [data protection inventory](../security/data-protection.md) to review what the installation stores, sends and logs. Include organization-specific fields, independent infrastructure and any retained downloads in your deployment assessment.

## Maps

The **Location** field always accepts typed coordinates. To add a map and a place search, set `maps` or `WRONGFORM_MAPS` on the API to an OpenStreetMap-compatible service:

```json
{ "provider": "map-osm/osm", "config": {
  "tileUrl": "https://tiles.example.com/{z}/{x}/{y}.png",
  "searchUrl": "https://nominatim.example.com/search" } }
```

Leave out `searchUrl` to hide the search. `attribution` (`text`, `url`), `maxZoom` (default 19) and `searchIntervalMs` (default 1000) are optional. An API key can be part of an address. It stays on the server. The addresses must use HTTPS and resolve to public IP addresses. The server checks the settings at startup.

WrongForm does not select a public service for you. The community servers at `tile.openstreetmap.org` and `nominatim.openstreetmap.org` have no availability guarantee and allow light use only. Read the [tile policy](https://operations.osmfoundation.org/policies/tiles/) and [search policy](https://operations.osmfoundation.org/policies/nominatim/) first, and prefer your own or a contracted service. The search interval, the search queue and the caches belong to one API process, so raise `searchIntervalMs` when you run several. The service receives the viewed map area, the search text and your installation's public URL. It does not receive the respondent's IP address. [Design](../adr/1691-location-field-and-map-providers.md)

## Email, SMS, and webhooks

Configure SMTP during setup or through deployment configuration to send invitations and one-time sign-in links. Sign-in links expire ten minutes after issuance. Request a new link if the previous one expired. For local testing, add `--profile mail` to Compose, set the SMTP URL to `smtp://mailpit:1025`, and use a sender such as `wrongform@example.test`. [Mailpit inbox](http://localhost:8025/)

For form phone verification, configure the `sms` object or `WRONGFORM_SMS`. Supported channel identifiers include `notify-sms-twilio/sms` and `notify-sms-netgsm/sms`. Set provider credentials through a protected configuration file or secret injection. [SMS configuration](../../docs/specs/phases/phase-1-core.md#22-konfigürasyon)

For a private webhook receiver, configure `security.webhookPrivateTargets` or `WRONGFORM_SECURITY_WEBHOOK_PRIVATE_TARGETS` on the API and worker. Use an explicit HTTPS origin and the permitted IP addresses. The certificate must match the origin, and the receiver's DNS records must resolve to permitted addresses. [Webhook delivery and network policy](../../docs/specs/phases/phase-6-workflow.md)

Webhooks can use port 443 by default. To allow other ports, set `security.webhookPorts` or `WRONGFORM_SECURITY_WEBHOOK_PORTS` on the API and worker to the full list, for example `[443,8443]`. A private target already includes its port and does not need an entry. Before upgrading from 0.9.0, add the ports your active webhooks use. Deliveries to other ports fail until the port is on the list. [Port policy](../adr/1676-limit-webhook-ports.md)

### Slack event notices

In the organization's **Settings → Plugins**, enable **Slack notifications** and save the incoming webhook URL as the plugin's **Slack incoming webhook URL** secret. Set **New response notices**, **Task assignment notices**, or both to true. The corresponding configuration keys are `submissionNotices` and `taskNotices`. The webhook determines the destination channel. Notices contain record references and, for new responses, the response number. [Slack webhook setup](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) · [Network connections](network-connections.md)

Workflow authors with plugin management and workspace response read access can also select **Slack** in the **Send notification** step. The workflow can branch on whether Slack accepted the notice.

### MCP form discovery

Enable **MCP integration** under the organization's **Settings → Plugins**. Create a tenant API key with the `forms:read` scope and configure the MCP client's Streamable HTTP URL as `https://<your-installation>/api/v1/plugins/mcp/mcp`. Set `Authorization: Bearer <tenant-api-key>` through the client's secret configuration. Use `list_forms` to read form metadata in pages. The organization audit log records each authenticated request as `mcp.request` with the tool name and the form, response, task or workspace ID it addresses. It does not record other text sent by the client. [Transport decision](../adr/1383-mcp-transport.md)

Use `get_form` with a form ID to read its draft. Include a version number to read the matching publication. Clients can discover current drafts and publications as resources, and open historical publications through the version URI template. Sensitive form definitions are excluded from both the description and schema snapshot. [Form resource decision](../adr/1384-mcp-form-resources.md)

With the `forms:create` scope, use `list_form_workspaces` to choose a destination and `create_form` to save a draft from a schema. A description requires `ai:use` and an organization Builder AI provider. A key with `forms:publish` can publish the reviewed draft revision through `publish_form`. Reuse the same idempotency key and input when retrying a create or publish call. [Authoring decision](../adr/1385-mcp-form-creation-and-publication.md)

With the `forms:edit` scope, call `propose_form_changes` with the saved draft revision and the proposed operations. Review the returned diff, then call `apply_form_changes` with the same operations and label, the returned confirmation, and an idempotency key. A confirmation lasts 30 minutes. Create another preview if the draft changes. [Edit confirmation decision](../adr/1386-confirm-mcp-form-edits.md)

With the `submissions:read` scope, use `query_submissions` to filter, sort, and page through responses, `get_submission` to read visible answers, and `aggregate_submissions` for counts and other measures. These tools omit respondent identity and protected answers. Aggregates suppress small groups.

Use `update_submission` with `submissions:edit` to change the status, tags, or assignee. Set `action` to `metadata` and include the revision tag from `get_submission`. To add a team note, use `action: "note"`, include an idempotency key, and grant the API key `submissions:comment` as well.

Use `generate_document` with `submissions:read`, `documents:read`, and `documents:generate` to queue a private PDF. Pass a submission ID, an idempotency key, and an optional template ID. Check the returned job ID at `GET /api/v1/document-jobs/<id>` using the same API key. [Document generation decision](../adr/1389-mcp-response-pdf-jobs.md)

Use `export_submissions` with `submissions:read` and `submissions:export` to queue a private export of every response to a form. Pass the form ID, a format and an idempotency key. Check the job at `GET /api/v1/exports/<id>` and download the file from `/content` below that address with the same API key. The file leaves out fields marked as sensitive. [Export decision](../adr/1675-name-mcp-calls-and-queue-exports.md)

Use `list_my_tasks` and `complete_task` with an API key that has `submissions:read` and an active session belonging to its creator in the same organization. A client using the member session must include its session cookies and CSRF header. A task decision is recorded under the member identity.

### Form confirmation redirects

Automatic redirects can target the installation and the verified organization origin serving the submission. To keep an existing external HTTPS destination, add its exact origin to `security.confirmationRedirectOrigins` before upgrading. In Compose, set `WRONGFORM_SECURITY_CONFIRMATION_REDIRECT_ORIGINS='["https://receipts.example.test","https://partner.example.test:8443"]'` and recreate the app container. In Helm, put the array in the installation configuration and roll out the API pods. A destination removed from the list falls back to a confirmation message, including on requests that replay a stored receipt. [Confirmation redirect policy](../adr/1178-allowlist-public-confirmation-redirects.md)

## Private file storage and PDF rendering

Filesystem storage is enabled by default in Compose. For a separate deployment, set `storage.localRoot` or `WRONGFORM_STORAGE_LOCAL_ROOT` to an absolute path that the app can access. New uploads can use a private S3 or Azure container.

| Storage backend | Configure |
| --- | --- |
| S3 | `WRONGFORM_STORAGE_DEFAULT=s3`, `WRONGFORM_STORAGE_S3_BUCKET`, and `WRONGFORM_STORAGE_S3_REGION` |
| S3-compatible service | The S3 settings plus `WRONGFORM_STORAGE_S3_ENDPOINT` and, if required, `WRONGFORM_STORAGE_S3_FORCE_PATH_STYLE=true` |
| Azure | `WRONGFORM_STORAGE_DEFAULT=azure`, `WRONGFORM_STORAGE_AZURE_CONTAINER`, and the protected `WRONGFORM_STORAGE_AZURE_CONNECTION_STRING` |

S3 authentication uses the AWS SDK credential chain. Retain the storage configuration used by existing files and in-flight uploads when changing the default backend.

For ClamAV scanning, enable the `scan` profile and configure the scanner address. Uploaded files stay in quarantine until the scan result is available.

```sh
WRONGFORM_ANTIVIRUS_HOST=clamav \
  docker compose -f deploy/docker-compose.yml --profile scan up -d --build --wait
```

For PDF rendering, create a protected token file and set `WRONGFORM_RENDERER_TOKEN_PATH` to its path. Run the renderer on a private network with Chromium sandbox support.

See the [resource limits](../security/resource-budgets.md) for renderer concurrency, worker jobs and client timeouts.

```sh
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.pdf.yml \
  --profile pdf up -d --build --wait
```

### Authenticate the PDF renderer over HTTPS

For TLS on the private renderer network, issue a PEM certificate with the DNS name `renderer`. Provide the server chain, its protected PEM key, and the trusted CA bundle using their file paths. The renderer process in the bundled image runs as UID 1000 and needs read access to the key.

```sh
export WRONGFORM_RENDERER_TLS_CA_PATH=/path/to/renderer-ca.pem
export WRONGFORM_RENDERER_TLS_CERT_PATH=/path/to/renderer-chain.pem
export WRONGFORM_RENDERER_TLS_KEY_PATH=/path/to/renderer.key
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.pdf.yml \
  -f deploy/docker-compose.pdf-tls.yml --profile pdf up -d --build --wait
```

Keep the renderer token configured. The worker uses the CA only for the configured renderer origin and checks the certificate hostname. For a separately configured private HTTPS renderer, set `pdfRenderer.caFile` or `WRONGFORM_PDF_RENDERER_CA_FILE` to an absolute PEM bundle path. Replace the mounted files and recreate the affected services when rotating them.

Helm can use a serving Secret and a separate CA Secret for the bundled renderer. [Helm renderer HTTPS](../../deploy/helm/wrongform/README.md#enable-verified-renderer-https)

Run `deploy/smoke-renderer-tls.sh` with `WRONGFORM_IMAGE` and `WRONGFORM_RENDERER_IMAGE` set to the built images to verify PDF and PNG production over HTTPS. On a Docker host that requires an additional Chromium sandbox profile for the isolated fixture, the existing `WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE` setting applies only to its temporary renderer. [Renderer sandbox fixture policy](../adr/0476-renderer-user-namespace-policy.md)

For a separate renderer, supply `WRONGFORM_PDF_RENDERER_ORIGIN` and `WRONGFORM_PDF_RENDERER_TOKEN_FILE`. Existing organizations can enable the Chromium PDF plugin from their plugin settings.

To measure five-page A4 PDF production, build the SDK with `pnpm exec turbo run build --filter=@wrongform/sdk`, set `WRONGFORM_IMAGE` and `WRONGFORM_RENDERER_IMAGE` to built production images, and run:

```sh
node apps/admin/test/e2e/automatic-pdf-latency.e2e.ts automatic-pdf-latency.json
```

The disposable Compose installation warms Chromium once, then measures 20 document requests through the final private download. Every file must contain five A4 pages and the P95 must stay below 3,000 ms. CI publishes the raw samples and image IDs as the `wrongform-automatic-pdf-latency` artifact. The fixture accepts the same local `WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE` setting as the TLS rehearsal.

## AI providers

For a local Ollama installation, start Ollama with `OLLAMA_NO_CLOUD=1` and set `WRONGFORM_OLLAMA_CLOUD_DISABLED=true`. Configure `WRONGFORM_OLLAMA_ORIGIN` and `WRONGFORM_OLLAMA_ADDRESS`. Use loopback when both processes share the same network namespace, or a private HTTPS endpoint with a certificate for that origin. Enable Ollama in the organization and select the model in AI settings. For response data, configure masking or blocking for sensitive fields in the organization's AI privacy settings. [AI provider and privacy settings](../../docs/specs/phases/phase-5-ai.md)

## Rehearse shared PostgreSQL capacity

Run the rehearsal from the PostgreSQL test host. With the default development setup, start PostgreSQL and run `pnpm test:db:prepare`. For a separate instance, use the same test database, role, and password (`wrongform`) and set `WRONGFORM_CAPACITY_DATABASE_PORT` to its loopback port. The rehearsal applies the core migrations to its own temporary database.

Set `WRONGFORM_CAPACITY_STORAGE_PATH` to an accessible path on the PostgreSQL data filesystem if it differs from the workspace filesystem. The full rehearsal seeds 1,000 organizations, 100,000 published form versions, and 50 million synthetic responses. It reports projected additional database space after the first 500,000 responses and refreshes the projection at each million from two million onward. By then the sample includes the smaller organizations as well as the measured form. It stops if the forecast would cross the disk reserve or if free space falls below it before a batch. A reserve stop reports the number of inserted responses, the target, available bytes and the reserve, including a stop before seeding. The reserve defaults to 8 GiB. Set `WRONGFORM_CAPACITY_RESERVE_GIB` to a higher whole number of GiB on a shared test host. Allow additional room for WAL and other processes. The test allows up to four hours.

```sh
WRONGFORM_DATABASE_TESTS=1 WRONGFORM_INSTALL_CAPACITY=full \
  WRONGFORM_CAPACITY_REPORT=/tmp/wrongform-capacity.json \
  pnpm exec vitest run --project node --maxWorkers=1 \
    packages/postgres/src/submission-inbox.integration.test.ts -t 'shared installation capacity'
```

The report records actual database counts and size, the PostgreSQL version, and twenty samples each for the first and continuation pages of the filtered inbox. Set the mode to `smoke` to check the rehearsal with a smaller data set. The `regression` mode keeps the 1,000 organizations, the 100,000 versions and the measured form, and seeds 10 million responses in total. A release candidate needs it together with the [recorded full rehearsal](evidence/shared-installation-capacity-932a6a53.json). [Acceptance rule](../adr/1672-accept-recorded-full-scale-with-regression.md)

The **Installation capacity** workflow on `main` accepts a candidate SHA from
main history. The smoke and regression modes use a GitHub-hosted runner. Full mode uses a
Linux self-hosted runner labelled `wrongform-capacity` with local Docker and
capacity for the full data set. The run starts a new loopback PostgreSQL
container and volume and uploads the raw and verified reports. The script
removes its container and volume before writing the verification report.
If cleanup fails, the run fails, logs the resource that could not be removed
and retains any raw measurements for diagnosis. The rehearsal
reads free space from the mounted volume inside the container before seeding
and before each batch. Set `WRONGFORM_CAPACITY_STORAGE_PATH` only when you
want to measure a specific accessible path on the PostgreSQL data filesystem.

```sh
gh workflow run installation-capacity.yml --ref main \
  -f mode=regression -f candidate="$(git rev-parse HEAD)"
```

For candidate evidence, prepare the build and run the full rehearsal from a
clean checkout of the candidate. Keep the report outside the checkout. The
report records the starting commit and whether the same checkout was clean
at both ends of the run. Verify the raw report without reloading the database.

```sh
node tooling/release/capacity-evidence.ts /tmp/wrongform-capacity.json "$(git rev-parse HEAD)"
```

The checker recomputes both nearest-rank P95 values and exits successfully
when they are below 500 ms and the full counts and candidate match. Keep the
raw report and the command output with the release evidence.

## Backup, restore, and audit

### Back up a Compose installation

`deploy/backup.sh` saves the PostgreSQL database and roles, the installation keys and settings, and the files in local storage. The installation keeps running. Choose a new directory for each backup.

```sh
deploy/backup.sh "/var/backups/wrongform/$(date -u +%Y%m%dT%H%M%SZ)"
```

The backup contains the master key and password hashes, so anyone who can read it can read your data. Copy it to another machine and encrypt that copy. Keep `deploy/.env`, the renderer token and any certificate files with it, because the script does not copy them. If you store uploads in S3 or Azure, or use assigned databases, back those up separately.

Run the script from a daily timer and check free disk space. Each run stores a full copy, so remove old backups according to your retention policy.

To restore, clone the repository on the new server, put back `deploy/.env`, and run the restore before you start WrongForm for the first time. Use an image of the same version as the backup. The script checks the backup's checksums and stops if the project already has data.

```sh
deploy/restore.sh /var/backups/wrongform/20270101T030000Z
```

Then start WrongForm with your usual Compose command, sign in, and download a known file. To rehearse a restore on the same server, set `COMPOSE_PROJECT_NAME` to an unused name and `WRONGFORM_PORT` to a free port for both commands.

### Back up other deployments

Use PostgreSQL-compatible `pg_dump` and `pg_restore` on the machine that runs the CLI. Keep connection files readable by the installation operator only.

```sh
wrongform backup create --database-url-file /run/secrets/wrongform-installation-url --output ./wrongform-snapshot
wrongform backup restore --database-url-file /run/secrets/wrongform-restore-url --input ./wrongform-snapshot
wrongform backup verify --database-url-file /run/secrets/wrongform-maintenance-url --input ./wrongform-snapshot
```

The backup includes a PostgreSQL archive and an inventory of private objects. Back up the object bytes, installation keys, and PostgreSQL role definitions separately. Restore into an empty database with the required roles before attaching the app. Verification uses a disposable database on the maintenance connection and checks row counts, migration digests, audit chains, and private object metadata against the manifest. Restore the separate object copy through your storage provider and check that an authorized user can download a known private document with the expected checksum. [Backup and restore behavior](../../docs/specs/phases/phase-7-enterprise.md#28-dağıtım-ve-operasyon)

In-flight PDF preview requests are temporary. Installation backups preserve the preview table definition and omit its rows. [Helm preview transport](../adr/1585-restore-document-previews-on-helm.md)

Export a tenant audit chain to a file and verify it locally.

```sh
wrongform audit export --database-url-file /run/secrets/wrongform-installation-url --tenant <tenant-id> > audit.jsonl
wrongform audit verify audit.jsonl
```

When a trusted chain head is saved separately, pass it with `--expected-head <sha256>`.

### Send audit records to another system

An attacker who controls the application server can also reach its local records. Send copies of the audit chains and the operational logs to a system with separate credentials. The packaged deployment leaves this step to the operator.

This script exports the platform chain and the chain of every organization, verifies each file and copies them to another host. It uses `psql` with a [connection service file](https://www.postgresql.org/docs/current/libpq-pgservice.html), so the password stays out of the process list. Give the remote account permission to add files only.

```sh
#!/bin/sh
# /usr/local/bin/wrongform-audit-archive
set -eu
umask 077
url_file=/run/secrets/wrongform-installation-url
destination=audit-archive@logs.example.org:wrongform
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
tenants=$(psql "service=wrongform" --no-align --tuples-only --command 'SELECT id FROM core.tenants ORDER BY id')
for scope in platform $tenants; do
  file="$staging/$stamp-$scope.jsonl"
  wrongform audit export --database-url-file "$url_file" --tenant "$scope" > "$file"
  wrongform audit verify "$file"
done
rsync --archive --ignore-existing "$staging/" "$destination/"
```

Run it from a timer. The export stops with an error when a chain is damaged, so alert on a failed unit.

```ini
# /etc/systemd/system/wrongform-audit-archive.service
[Service]
Type=oneshot
ExecStart=/usr/local/bin/wrongform-audit-archive

# /etc/systemd/system/wrongform-audit-archive.timer
[Timer]
OnCalendar=hourly
Persistent=true

[Install]
WantedBy=timers.target
```

```sh
systemctl enable --now wrongform-audit-archive.timer
```

For the operational logs, configure the container runtime or the process supervisor. This Compose file sends them to a syslog collector over TLS. Save it as `log-delivery.yml` and add it to the Compose command with `-f log-delivery.yml`. [Docker syslog driver](https://docs.docker.com/engine/logging/drivers/syslog/)

```yaml
services:
  app:
    logging:
      driver: syslog
      options:
        syslog-address: tcp+tls://logs.example.org:6514
        syslog-tls-ca-cert: /etc/wrongform/log-collector-ca.pem
        syslog-format: rfc5424micro
        tag: wrongform-app
```

## Logging and telemetry

The installation operator controls access to the infrastructure logs and their retention. Keep the clocks of the app, worker, database, renderer, proxy and collectors synchronized so records from different services can be compared.

| Source | Records and destination | Access and retention |
| --- | --- | --- |
| API, worker and plugins | WrongForm writes structured operational records to stderr. Messages cover startup and service failures, background work and plugin diagnostics. Plugin records can include the plugin, tenant and request identifiers from the active context. | Docker, Kubernetes or the process supervisor controls capture, access and rotation. WrongForm has no separate operational log store. |
| Organization and platform audit | PostgreSQL holds append-only audit entries and their hash chains. Records identify the time, scope, actor, action and affected resource. Where available, the source event identifier connects the audit entry to the originating event. | Organization readers need `audit:read` in the active organization. The installation operator runs CLI exports with the installation database credential. Audit entries persist in PostgreSQL across restarts. Configure retention for database backups and exported copies separately. |
| Audit export | The CLI writes JSON Lines for the selected scope to stdout. The caller chooses where to save it. A local verifier checks the chain. | Store exports and any trusted chain heads in restricted storage. Retention and deletion of exports are controlled by the operator. |
| PDF renderer, PostgreSQL, reverse proxy and optional ClamAV | Each service produces its own operational diagnostics. The bundled Caddy configuration leaves request access logging disabled. | Service and infrastructure configuration controls access, logging levels and retention. Use restrictive settings for database statements and proxy request metadata. |
| Browser | Admin and runtime code execute in the user's browser. Browser console output is local to the browser or tools attached to it. | Browser console capture is controlled by the user or the test runner. |
| Optional OTLP | Set `WRONGFORM_TELEMETRY_OTLP_ENDPOINT` to the collector's OTLP/HTTP base address. WrongForm sends HTTP traces and latency metrics using route templates, methods, status codes and timings. | The operator controls the collector and its retention. Audit storage and verification remain local. |

The production application and PDF renderer images set `NODE_OPTIONS=--disable-sigusr1` to prevent `SIGUSR1` from opening the Node inspector. Include that flag if you override `NODE_OPTIONS`. [Node runtime option](https://nodejs.org/api/cli.html#--disable-sigusr1)

Use the audit timeline for administrative changes and security events. In the operational stream, match the response's `X-Request-ID` to `requestId` for a matched request rejection (400, 413, 415 or 422), business-rule refusal (402), access denial (403), rate-limit refusal (429), or an exception that produced a 5xx response. The record includes the status and the static operation identifier where available. Request and exception contents are omitted. Audit times are exported in UTC. The JSON stream also includes timestamps. Plugin fields such as credentials, session tokens and values marked sensitive are masked before the writer emits a record. Review any independent proxy, database or container forwarding before including those records in a central store.

The realtime connection used by the form builder writes the same kind of warning when it refuses another origin, an organization access policy, a malformed message or a connection above its limit. The record holds the static operation `openRealtime` and a fixed reason. A failed connection setup is written as an error with its error code. [Realtime refusals](../adr/1669-record-realtime-refusals-locally.md)

The submission guard records discarded responses in the local operational stream, including when telemetry is disabled. These warnings contain only the generated request identifier and static operation identifier. [Submission diagnostics](../adr/1604-record-discarded-submissions-locally.md)

## Local password requirements

The [management sign-in and recovery guide](../security/authentication.md) describes the available sign-in methods, their attempt limits and recovery steps.

New local passwords require at least eight Unicode characters. Organization managers can raise the minimum in **Settings → General → Password requirements**. A member who belongs to several active organizations must meet the highest minimum. Existing passwords keep working until members change them.

An upgraded installation may show a legacy breach-list requirement in this section. A manager can select **Remove the legacy breach-list requirement** and save to let members change their passwords under the local length rules.

### Upgrade the password hash format

For a deployment running a revision older than `f3a4ce02`, first roll out the reader image built from that commit to every API replica. Then roll out the v2 writer image. Use the same database throughout the rollout. Keep the reader image as the rollback baseline. It reads both password formats. [Password profile rollout decision](../adr/1122-prepare-scrypt-profile-upgrade.md)

New local passwords use the v2 scrypt profile. After successful password verification, an older hash is replaced with a fresh v2 hash. The existing password and sessions remain valid. [Password profile activation](../adr/1123-activate-scrypt-v2.md)

## Runtime dependencies

Find the `wrongform-runtime-sbom` artifact in the CI run for the commit you deploy. The CycloneDX JSON file lists the direct and transitive application dependencies for the deployment, administration frontend, form runtime, and PDF renderer.

The `wrongform-production-advisories` artifact records the production lockfile check against the npm registry advisories. The source job fails if the registry reports an advisory at moderate severity or above. Run the same check locally with `pnpm audit --prod --audit-level moderate`. [pnpm audit](https://pnpm.io/cli/audit)

Generate the same inventory locally from the pinned workspace lockfile.

```sh
pnpm sbom:runtime --out wrongform-runtime.cdx.json
```

## Sign image archives for offline deployment

On the build host, use Docker and Cosign 3.1.6 to package the application and PDF renderer images you intend to deploy. Set `WRONGFORM_IMAGE` and `WRONGFORM_RENDERER_IMAGE` to their local image tags. Generate a signing key once in a protected directory and keep the private key on the signing host. Choose a new output directory under an existing parent directory. [Cosign self-managed keys](https://docs.sigstore.dev/cosign/key_management/signing_with_self-managed_keys/) · [Archive packaging](../adr/1277-publish-verified-offline-image-bundles-atomically.md)

```sh
deploy/sign-images.sh /path/to/private/cosign.key /path/to/trusted/cosign.pub /path/to/archives \
  "${WRONGFORM_IMAGE:?}" "${WRONGFORM_RENDERER_IMAGE:?}"
```

On the destination host, obtain the trusted public key through an authenticated channel. Place the archive, digest file and signature bundle in a directory you control. The verifier computes the digest from the archive you plan to load and checks that exact manifest line with the trusted key. [Cosign verification guide](https://docs.sigstore.dev/cosign/verifying/verify/) · [Archive verification](../adr/1276-bind-offline-image-signatures-to-the-archive.md)

```sh
deploy/verify-signed-images.sh /path/to/trusted/cosign.pub /path/to/archives &&
docker image load -i /path/to/archives/wrongform-images.tar
```

The required Docker Compose CI job runs both commands with freshly packaged images and a temporary signing key. It checks that packaging preserves an existing destination and rejects mismatched keys. Verification rejects a changed archive, a changed digest, a signed digest for another filename or an unrelated bundle. [Deployment workflow](../../.github/workflows/ci.yml)

For an offline release, download the runtime CycloneDX SBOM from the CI run for
the image build's commit. Build the application and renderer with
`--build-arg WRONGFORM_IMAGE_REVISION="$candidate"`, where `candidate` is
the full commit SHA. The Compose build also reads this value from the
`WRONGFORM_IMAGE_REVISION` environment variable.
Include the SBOM and candidate SHA when signing and use the accepted
candidate SHA when verifying. The signed checksum covers the archive, SBOM
and candidate metadata. Verification reads the two image configurations
directly from the archive and checks their digests, component labels and
revision before Docker loads the image archive.
[ADR 1500](../adr/1500-sign-the-runtime-sbom-with-offline-images.md)

```sh
deploy/sign-images.sh --candidate "$candidate" --sbom /path/to/ci/wrongform-runtime.cdx.json \
  /path/to/private/cosign.key /path/to/trusted/cosign.pub /path/to/archives \
  "${WRONGFORM_IMAGE:?}" "${WRONGFORM_RENDERER_IMAGE:?}"
deploy/verify-signed-images.sh --candidate "$candidate" /path/to/trusted/cosign.pub /path/to/archives
```

## Maintenance and data placement

| Environment variable | Purpose |
| --- | --- |
| `WRONGFORM_MAINTENANCE_PRUNE_ORPHAN_UPLOADS=1` | Enables the scheduled cleanup of unclaimed uploads after both the upload and respondent session have expired for at least 24 hours. |
| `WRONGFORM_MAINTENANCE_PRUNE_EXPIRED_EXPORTS=1` | Enables scheduled removal of expired export file bytes from the current database placement while retaining job and file metadata. |
| `WRONGFORM_MAINTENANCE_RESPONSE_RETENTION_MAX_DAYS` | Sets an optional upper bound for response retention rules in newly published forms. |

WrongForm uses the bundled local key provider to protect organization response keys. Back up the installation master key with the database and keep both backups in protected storage. Organization managers can open **Settings → General → Response encryption** to check whether their active key can be opened. The check leaves the key and response data untouched. If the check reports that no key exists, select **Prepare response key** before collecting sensitive responses in an assigned organization.

The [cryptographic inventory](../security/cryptography.md) records which data the installation master key and organization keys protect, which copies a restore needs, and how to track provider credentials and certificates.

Rotate a tenant's response data key using the current key version. The scheduled worker rewrites older response envelopes on the organization’s current storage placement. The primary database retains wrapped key versions for encrypted data that still uses them. To encrypt legacy sensitive values, run `seal-legacy` in batches and pass the reported `next` value to `--after` until `next` is null.

```sh
wrongform encryption rotate --config-file /var/lib/wrongform/config.json --tenant <tenant-id> --current-version <version>
wrongform encryption seal-legacy --config-file /var/lib/wrongform/config.json --tenant <tenant-id> --limit 100
wrongform partitions inspect --database-url-file /run/secrets/wrongform-installation-url
```

### Replace the installation master key

Replace the master key on your own schedule, or when someone without a need for it may have seen it. The command re-encrypts stored secrets, organization response keys, authenticator app secrets, protected receipt addresses and payment records on the primary database and every configured dedicated database.

1. Create and verify a [backup](#backup-restore-and-audit), and keep the current key with it. Backups made before the replacement need the current key.
2. Write a new key to a protected file.
3. Stop every API and worker process.
4. Run the command with the configuration that still contains the current key.
5. Put the new key in `masterKey` or `WRONGFORM_MASTER_KEY` for every process, then start them.
6. Remove the new key file.

```sh
(umask 077 && openssl rand -base64 32 > /run/secrets/wrongform-new-master-key)
wrongform encryption replace-master-key --config-file /var/lib/wrongform/config.json \
  --new-key-file /run/secrets/wrongform-new-master-key --offline
```

The output lists the re-encrypted records for each database. If the command stops early, run it again with the same new key file. From the moment the new key is active, processes that use the previous key fail to start with `secret.master_key_mismatch`, and the new key opens every record.

`"complete": false` means that some records could not be opened with any known key. The `unreadable` counts show their type. These records were already unreadable before the replacement, and the command leaves them unchanged.

Everyone signs in to the management pages again. Links to response tracking, corrections and approvals that were already sent keep working. Private file links that were opened before the replacement stop working and can be requested again.

WrongForm keeps the previous keys in the database, encrypted with the new key. A person who has both a previous key and a copy of the database can still read short-lived retry records, waiting invitations and team notices, and pinned analysis plans. They can also test email addresses against stored digests and derive tracking, correction and approval links. [Design](../adr/1671-replace-installation-master-key.md)

### Stage a dedicated tenant database

Define the separate PostgreSQL database in `databaseTargets`. Run `wrongform tenant-database migrate` for that target, then `reserve` it for the organization. Use `preflight` to check ownership and migration checksums, and `inventory` to compare the live tables and their foreign keys.

Stop writers on both databases. Run the full staging and verification command with the configuration file, organization ID, and database target reference.

```sh
wrongform tenant-database copy-all --config-file /path/to/wrongform.config.json \
  --tenant <tenant-id> --target <database-reference> --offline
```

The command reports counts from each copy stage and the final row comparison. If a stage fails, resolve the reported issue while both databases remain offline, then rerun the command with the same options. Completed copy stages are checked again. Use `verify-copy --offline` with the same options to repeat just the comparison. Custom plugin tables require read access for the installation’s platform database role. A verification failure reports the affected table.

Keep writers stopped and activate the verified target.

```sh
wrongform tenant-database activate --config-file /path/to/wrongform.config.json \
  --tenant <tenant-id> --target <database-reference> --offline
```

Activation verifies the staged data again, enables the target, then updates the primary placement. A retry reports the active placement if the switch already completed. Start the API and workers after the command succeeds. Keep the primary database configured for identity, encryption keys, and installation settings. [Installation CLI reference](../../docs/specs/01-architecture.md) · [Phase 7 plan](../../docs/specs/phases/phase-7-enterprise.md)

Primary cleanup workers preserve private objects referenced by retained rows for organizations assigned to a dedicated database.
