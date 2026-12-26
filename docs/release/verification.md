# Release verification

These measurements and rehearsals are for WrongForm maintainers and release candidates. You do not need them to run an installation.

## Rehearse shared PostgreSQL capacity

Run the rehearsal from the PostgreSQL test host. With the default development setup, start PostgreSQL and run `pnpm test:db:prepare`. For a separate instance, use the same test database, role, and password (`wrongform`) and set `WRONGFORM_CAPACITY_DATABASE_PORT` to its loopback port. The rehearsal applies the core migrations to its own temporary database.

Set `WRONGFORM_CAPACITY_STORAGE_PATH` to an accessible path on the PostgreSQL data filesystem if it differs from the workspace filesystem. The full rehearsal seeds 1,000 organizations, 100,000 published form versions, and 50 million synthetic responses. It reports projected additional database space after the first 500,000 responses and refreshes the projection at each million from two million onward. By then the sample includes the smaller organizations as well as the measured form. It stops if the forecast would cross the disk reserve or if free space falls below it before a batch. A reserve stop reports the number of inserted responses, the target, available bytes and the reserve, including a stop before seeding. The reserve defaults to 8 GiB. Set `WRONGFORM_CAPACITY_RESERVE_GIB` to a higher whole number of GiB on a shared test host. Allow additional room for WAL and other processes. The test allows up to four hours.

```sh
WRONGFORM_DATABASE_TESTS=1 WRONGFORM_INSTALL_CAPACITY=full \
  WRONGFORM_CAPACITY_REPORT=/tmp/wrongform-capacity.json \
  pnpm exec vitest run --project node --maxWorkers=1 \
    packages/postgres/src/submission-inbox.integration.test.ts -t 'shared installation capacity'
```

The report records actual database counts and size, the PostgreSQL version, and twenty samples each for the first and continuation pages of the filtered inbox. Set the mode to `smoke` to check the rehearsal with a smaller data set. The `regression` mode keeps the 1,000 organizations, the 100,000 versions and the measured form, and seeds 10 million responses in total. A release candidate needs it together with the [recorded full rehearsal](../operations/evidence/shared-installation-capacity-932a6a53.json). [Acceptance rule](../adr/1672-accept-recorded-full-scale-with-regression.md)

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

## Measure PDF production

To measure five-page A4 PDF production, build the SDK with `pnpm exec turbo run build --filter=@wrongform/sdk`, set `WRONGFORM_IMAGE` and `WRONGFORM_RENDERER_IMAGE` to built production images, and run:

```sh
node apps/admin/test/e2e/automatic-pdf-latency.e2e.ts automatic-pdf-latency.json
```

The disposable Compose installation warms Chromium once, then measures 20 document requests through the final private download. Every file must contain five A4 pages and the P95 must stay below 3,000 ms. CI publishes the raw samples and image IDs as the `wrongform-automatic-pdf-latency` artifact. The fixture accepts the same local `WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE` setting as the TLS rehearsal.

## Check the renderer over HTTPS

Run `deploy/smoke-renderer-tls.sh` with `WRONGFORM_IMAGE` and `WRONGFORM_RENDERER_IMAGE` set to the built images to verify PDF and PNG production over HTTPS. On a Docker host that requires an additional Chromium sandbox profile for the isolated fixture, the existing `WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE` setting applies only to its temporary renderer. [Renderer sandbox fixture policy](../adr/0476-renderer-user-namespace-policy.md)
