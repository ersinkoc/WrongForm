# WrongForm plugin directory

From the repository root, run `pnpm build:plugin-directory`. The command builds the workspace plugins, verifies each package against the current kernel and writes the site and catalog to `apps/plugins-site/dist`.

Run `pnpm --filter @wrongform/plugins-site preview` to open the result locally. Use any static HTTP server to host the same directory.

The nightly **Plugin compatibility** workflow stores the site as an artifact. Its catalog includes packages that failed, and the verification command exits unsuccessfully in that case. To inspect an individual package failure, run `node tooling/create-wrongform-plugin/dist/cli.js check --directory plugins/<folder>` after the workspace build.
