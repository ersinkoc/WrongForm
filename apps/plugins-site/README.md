# WrongForm plugin directory

From the repository root, run `pnpm build:plugin-directory`. The command builds the workspace plugins, verifies each package against the current kernel and writes the site and catalog to `apps/plugins-site/dist`.

Run `pnpm --filter @wrongform/plugins-site preview` to open the result locally. Use any static HTTP server to host the same directory.

The nightly **Plugin compatibility** workflow stores the site as an artifact. Its catalog includes packages that failed, and the verification command exits unsuccessfully in that case. To inspect an individual package failure, run `node tooling/create-wrongform-plugin/dist/cli.js check --directory plugins/<folder>` after the workspace build.

The catalog build queries public npm for the `wrongform-plugin` keyword. It reads release manifests only from archives that match the npm registry's SHA-512. npm releases use a separate tab and do not inherit workspace conformance results.

The provenance badge uses npm's signature auditor against an inventory of exact versions. The build downloads registry metadata and archives without installing the packages or running their code. GNU tar reads only the distribution manifest from the archive and writes it to standard output. The catalog displays a partial or unavailable state if registry metadata or archives cannot be read.

The nightly workflow runs conformance for integrity-verified community archives in individual offline Docker containers. To reproduce the check locally, make the repository's `node:26.13.1-bookworm-slim` image available and run `WRONGFORM_CHECK_COMMUNITY=1 pnpm build:plugin-directory`. The checker uses only the workspace's locked dependencies and the archive's declared distribution files. New runtime dependencies from an npm release are never installed.

Run the isolated checker fixture with `WRONGFORM_COMMUNITY_INTEGRATION=1 pnpm exec vitest run --project node apps/plugins-site/scripts/community-check.test.ts` after building the directory and its workspace packages.
