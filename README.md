# WrongForm

WrongForm is a self-hosted platform for building forms, collecting responses, and turning them into approvals, exports, and archival PDFs. It runs on PostgreSQL and keeps each organization's workspace, forms, and responses scoped to that organization.

## What you can do

- **Build and publish forms.** Use the visual editor to design forms with conditional fields, repeating sections, validation, and translations. Share a public response link without requiring respondents to create an account.
- **Manage responses.** Review submissions in an organization inbox, filter and export results, and control access to sensitive fields and uploaded files.
- **Run approval workflows.** Assign tasks, collect decisions, and render completed records as A4 PDFs.
- **Operate your own installation.** Create organizations and workspaces, manage members and roles, and configure private storage, email delivery, and optional AI providers.

## Get started with Docker Compose

Install Docker with the Compose plugin, clone this repository, and run these commands from its root. They start the published 1.0.0 image for `linux/amd64`.

```sh
echo 'WRONGFORM_IMAGE=ghcr.io/ersinkoc/wrongform:1.0.0' >> deploy/.env
docker compose -f deploy/docker-compose.yml up -d --no-build --wait
docker compose -f deploy/docker-compose.yml exec -T app cat /var/lib/wrongform/setup-key
```

Open the admin console and enter the setup key to create the first platform administrator. When the authenticator enrollment screen appears, scan its QR code and enter the six-digit code from your authenticator app. Keep the setup key and recovery codes private. [Admin console](http://localhost:3000/admin/)

A password and an authenticator are sufficient for the default platform sign-in. Configure SMTP if you want to send invitations or sign-in links by email. [Email configuration](docs/operations/self-hosting.md#email-sms-and-webhooks)

To explore the editor with sample data, run this command after creating the administrator.

```sh
docker compose -f deploy/docker-compose.yml exec -T app wrongform seed-demo \
  --database-url-file /var/lib/wrongform/installation-url
```

Select **WrongForm Demo** in the organization switcher and open **Forms**. The seed includes example workspaces and a sample form when the core field plugin is enabled. For installations with multiple active platform administrators, use `seed-demo --owner-email <email>` to select the demo owner.

Compose binds the app to localhost and stores PostgreSQL data, installation settings, and uploaded files in Docker volumes. To share forms outside the machine, follow the server steps, which add a public hostname and HTTPS. [Install on a server](docs/operations/self-hosting.md#install-on-a-server)

To run WrongForm as a single container on your own deployment platform, follow the NineDeploy guide. It builds the `Dockerfile` and connects a managed PostgreSQL database. [Deploy with NineDeploy](docs/operations/ninedeploy.md)

To run your own changes, leave `WRONGFORM_IMAGE` unset and start Compose with `--build` instead of `--no-build`.

## Sign in and share forms

The installation home page links to both sign-in screens. [Installation home](http://localhost:3000/)

- **Organization members** choose **Organization sign-in** on the installation home page, sign in to their account, and select an organization they belong to. An organization can require a work account or a second verification step.
- **Platform administrators** choose **Platform administration** on the installation home page to manage the installation. To work on forms, open an organization where the account has a membership. The demo seed makes the chosen administrator an owner of the demo organization.
- **Respondents** open the public link copied from a published form. The form can request verification or a password if its access settings require it.

## Local development

Use the Node.js version in [`.nvmrc`](.nvmrc) and the pnpm version pinned in [`package.json`](package.json). With Node.js, pnpm, and Docker available, run the following.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The Vite admin console listens on port 5173. The development API and worker use port 3000, and the development PostgreSQL instance uses port 5433. The local setup key is stored at `~/.local/state/wrongform/workspace/setup-key`. [Development admin console](http://127.0.0.1:5173/admin/)

Run the verification suite and build the workspace.

```sh
pnpm exec playwright install chromium
pnpm verify
pnpm build
```

Use `pnpm dev:services` for the PostgreSQL and Mailpit fixtures used by integration tests. Run `pnpm test:db` with that PostgreSQL service available. [Repository working rules](AGENTS.md)

## Write a country plugin

Generate a locale starter from the workspace root. Replace `xx` with the lowercase country code.

```sh
pnpm plugin:new locale-xx --template locale
pnpm install
pnpm --filter wrongform-plugin-locale-xx build
pnpm --filter wrongform-plugin-locale-xx check
```

Add your identifier rule in `src/field.ts`, verified address and phone formats in `src/locales.ts`, and translations in `src/messages.ts`. Customize the consent block in `src/consent.ts` before using it. Run the generated conformance test with `pnpm --filter wrongform-plugin-locale-xx test`. The built-in German and Estonian packages show complete examples. [Plugin SDK](docs/specs/06-plugin-sdk.md)

## Architecture and documentation

WrongForm is a TypeScript monorepo built around a small kernel that manages plugins, permissions, and persistence. Field types, storage adapters, and AI providers are delivered as plugins. The shared form engine evaluates rules on the server and in the browser. The React administration and respondent apps use Tailwind CSS, and the administration UI uses Radix primitives. PostgreSQL stores tenant data and the job queue.

| Area | Where to start |
| --- | --- |
| Deployment, email, storage, and maintenance | [Self-hosting guide](docs/operations/self-hosting.md) |
| NineDeploy or a single container | [NineDeploy guide](docs/operations/ninedeploy.md) |
| Kubernetes | [Helm chart](deploy/helm/wrongform/README.md) |
| Core architecture and tenancy | [Architecture](docs/specs/01-architecture.md) · [Data model](docs/specs/03-data-model.md) |
| Form schema and rules | [Form schema](docs/specs/04-form-schema.md) · [Expression language](docs/specs/05-expression-language.md) |
| Publishing and sharing | [Embed a form](apps/docs/content/form-embedding.md) · [Custom domains](apps/docs/content/deploy/custom-domains.md) |
| Integrations | [TypeScript SDK](apps/docs/content/api/sdk.md) · [OpenAPI type generation](apps/docs/content/api/openapi.md) · [Webhooks](apps/docs/content/api/webhooks.md) |
| Plugin development and API reference | [Plugin SDK](docs/specs/06-plugin-sdk.md) · [HTTP API](docs/specs/07-api.md) |
| Implementation status | [Project overview](docs/specs/00-overview.md) · [Phase plans](docs/specs/phases/) |

A running installation serves its OpenAPI document at [`/api/v1/openapi.json`](http://localhost:3000/api/v1/openapi.json).

## Changes

The [changelog](CHANGELOG.md) lists published versions and the changes waiting for the next one.

## License

WrongForm is released under the [MIT License](LICENSE).
