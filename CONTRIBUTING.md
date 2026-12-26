# Contributing to WrongForm

Report bugs and propose features in the [issue tracker](https://github.com/ersinkoc/WrongForm/issues). Report vulnerabilities privately as described in the [security policy](SECURITY.md).

## Set up

You need the Node.js version in [`.nvmrc`](.nvmrc), the pnpm version pinned in [`package.json`](package.json), and Docker.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

| Service | Address |
| --- | --- |
| Admin console | [127.0.0.1:5173/admin/](http://127.0.0.1:5173/admin/) |
| API and worker | Port 3000 |
| PostgreSQL | Port 5433 |

The setup key is stored at `~/.local/state/wrongform/workspace/setup-key`.

## Make a change

1. Read the [repository rules](AGENTS.md). They apply to people and to coding agents.
2. If the change alters behavior, update the [specification](docs/specs/00-overview.md) in the same commit. Record a design decision in [`docs/adr`](docs/adr/).
3. Add tests for the behavior you change.
4. Add a line to the [changelog](CHANGELOG.md) if people who run, use or extend WrongForm will notice the change.

## Check your work

```sh
pnpm exec playwright install chromium
pnpm verify
pnpm build
```

`pnpm verify` runs the type checks, size limit, lint, architecture rules and tests. The database tests run separately and need the development PostgreSQL:

```sh
pnpm dev:services
pnpm test:db
```

## Write a plugin

Field types, country packages, storage and other integrations are plugins that use only the [plugin SDK](docs/specs/06-plugin-sdk.md). This example creates a country package. Replace `xx` with the lowercase country code.

```sh
pnpm plugin:new locale-xx --template locale
pnpm install
pnpm --filter wrongform-plugin-locale-xx build
pnpm --filter wrongform-plugin-locale-xx check
pnpm --filter wrongform-plugin-locale-xx test
```

Add your identifier rule in `src/field.ts`, verified address and phone formats in `src/locales.ts`, and translations in `src/messages.ts`. Review the consent block in `src/consent.ts` before anyone uses it. The built-in German and Estonian packages show complete examples.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
