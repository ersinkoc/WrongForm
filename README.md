# WrongForm

WrongForm is a self-hosted platform for building forms, collecting responses, and turning them into approvals, exports, and archival PDFs. It runs on PostgreSQL and keeps each organization's workspace, forms, and responses scoped to that organization.

## What you can do

- **Build and publish forms.** Use the visual editor to design forms with conditional fields, repeating sections, validation, and translations. Share a public response link without requiring respondents to create an account.
- **Manage responses.** Review submissions in an organization inbox, filter and export results, and control access to sensitive fields and uploaded files.
- **Run approval workflows.** Assign tasks, collect decisions, and render completed records as A4 PDFs.
- **Operate your own installation.** Create organizations and workspaces, manage members and roles, and configure private storage, email delivery, and optional AI providers.

## Get started with Docker Compose

You need Git and Docker with the Compose plugin on a `linux/amd64` machine. The app and its database used about 350 MB of memory when idle in our test. The optional PDF renderer can use up to 1 GB more.

1. Clone the repository, select the published image and start WrongForm.

   ```sh
   git clone https://github.com/ersinkoc/WrongForm.git
   cd WrongForm
   echo 'WRONGFORM_IMAGE=ghcr.io/ersinkoc/wrongform:1.0.0' >> deploy/.env
   docker compose -f deploy/docker-compose.yml up -d --no-build --wait
   ```

2. Read the setup key.

   ```sh
   docker compose -f deploy/docker-compose.yml exec -T app cat /var/lib/wrongform/setup-key
   ```

3. Open the [admin console](http://localhost:3000/admin/), enter the setup key and create the first platform administrator. You can leave the email settings empty for now.
4. Scan the QR code with an authenticator app and enter the six-digit code. Keep the recovery codes in a safe place.
5. Add a demo organization with a sample form.

   ```sh
   docker compose -f deploy/docker-compose.yml exec -T app wrongform seed-demo \
     --database-url-file /var/lib/wrongform/installation-url
   ```

   Select **WrongForm Demo** in the organization switcher and open **Forms**. If the installation has several platform administrators, add `--owner-email <email>` to choose the owner of the demo.

If port 3000 is in use, add `WRONGFORM_PORT=<port>` to `deploy/.env` before you start.

`docker compose -f deploy/docker-compose.yml down` stops WrongForm and keeps your data. The database, keys and uploaded files are stored in Docker volumes.

### Next steps

| You want to | Read |
| --- | --- |
| Share forms outside this machine, with a hostname and HTTPS | [Install on a server](docs/operations/self-hosting.md#install-on-a-server) |
| Send invitations and sign-in links | [Email](docs/operations/self-hosting.md#email-sms-and-webhooks) |
| Generate PDF documents | [Set up the PDF renderer](docs/operations/self-hosting.md#set-up-the-pdf-renderer) |
| Move to a newer version | [Update](docs/operations/self-hosting.md#update-a-compose-installation) |
| Protect your data | [Back up and restore](docs/operations/self-hosting.md#back-up-a-compose-installation) |
| Use a deployment platform or one container | [NineDeploy guide](docs/operations/ninedeploy.md) |
| Use Kubernetes | [Helm chart](deploy/helm/wrongform/README.md) |

To run your own changes, leave `WRONGFORM_IMAGE` unset and start Compose with `--build` instead of `--no-build`.

## Sign in and share forms

The installation home page links to both sign-in screens. [Installation home](http://localhost:3000/)

- **Organization members** choose **Organization sign-in** on the installation home page, sign in to their account, and select an organization they belong to. An organization can require a work account or a second verification step.
- **Platform administrators** choose **Platform administration** on the installation home page to manage the installation. To work on forms, open an organization where the account has a membership. The demo seed makes the chosen administrator an owner of the demo organization.
- **Respondents** open the public link copied from a published form. The form can request verification or a password if its access settings require it.

## Documentation

The user guide covers forms, links, responses, documents, workflows and administration in English and Turkish. It is part of the documentation site, which you can open from a checkout with Node.js and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@wrongform/docs
pnpm --filter @wrongform/docs preview
```

The [documentation index](docs/README.md) lists every guide by topic. A running installation serves its OpenAPI document at [`/api/v1/openapi.json`](http://localhost:3000/api/v1/openapi.json).

## Development

[CONTRIBUTING.md](CONTRIBUTING.md) describes the local setup, the checks and how to propose a change. To add a country or another capability, start with the plugin template. [Write a plugin](CONTRIBUTING.md#write-a-plugin)

WrongForm is a TypeScript monorepo built around a small kernel that manages plugins, permissions, and persistence. Field types, storage adapters, and AI providers are delivered as plugins. The shared form engine evaluates rules on the server and in the browser. The administration and respondent apps use React. PostgreSQL stores tenant data and the job queue. [Architecture](docs/specs/01-architecture.md)

## Changes and security

The [changelog](CHANGELOG.md) lists published versions and the changes waiting for the next one. Report vulnerabilities privately as described in the [security policy](SECURITY.md).

## License

WrongForm is released under the [MIT License](LICENSE).
