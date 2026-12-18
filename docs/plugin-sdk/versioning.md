# Plugin SDK versioning

## Compatibility

The stable plugin API starts at `@wrongform/plugin-sdk@1.0.0`. It covers the root export and `@wrongform/plugin-sdk/client`, including their public types and documented registration and setup behavior. The [API report](../../packages/plugin-sdk/api.md) records the declarations shipped at those entry points. Use the documented imports in plugin source code. [Plugin SDK specification](../specs/06-plugin-sdk.md)

The SDK follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). The 1.x line preserves compatibility for plugins using the published contract.

| Release | Changes |
| --- | --- |
| Patch | Compatible fixes that restore documented behavior |
| Minor | Compatible additions and new deprecations |
| Major | Incompatible changes, including removal of previously public APIs |

The plugin manifest's `engine` range declares the WrongForm host versions the plugin supports. Choose it from the host versions you test. The SDK package version describes the SDK API used to build the plugin. [Manifest contract](../specs/06-plugin-sdk.md#2-manifest)

## Deprecation

Mark a deprecated public API with `@deprecated` and name the replacement in the declaration and release notes. Include a migration example when callers need to change a registration or data shape. Retain the deprecated API and its compatibility tests throughout its current major version. Remove it in a later major release with a migration note.

## Package preparation

`@wrongform/schema`, `@wrongform/engine` and `@wrongform/plugin-sdk` ship at the same version. The archives pin dependencies within that set to the exact release version. npm consumers can install `@wrongform/plugin-sdk` and receive its two transitive WrongForm dependencies automatically once the release is available.

```bash
pnpm sdk:release:check 1.0.0
pnpm sdk:release:check 1.0.0 ./sdk-release-1.0.0
```

The first command builds and checks the candidate. The optional output path retains the three verified tarballs in a new directory. The check installs the SDK in a fresh project, resolves its WrongForm dependencies from the candidate archives, and exercises both SDK entry points with Node.js and strict TypeScript. Actual publication follows the [Phase 8 release gates](../specs/phases/phase-8-ecosystem.md#4-çıkış-kapısı).

Main CI keeps the tested 1.0.0 archives in the **wrongform-sdk-release-1.0.0** artifact. Its manifest records the commit, CI run and SHA-256 digest of each archive. The release candidate check verifies the downloaded bytes before recording the digests. [Release checklist](../release/1.0-checklist.md)

After candidate acceptance, publish those exact tarballs in dependency order. From the directory containing `sdk-release`, use the authenticated npm publisher for the `@wrongform` scope.

```bash
(
  set -e
  for package in schema engine plugin-sdk; do
    npm publish --ignore-scripts --access public --registry https://registry.npmjs.org \
      "./sdk-release/wrongform-$package-1.0.0.tgz"
  done
)
```

If publication stops partway through, run the verification below. Resume with the missing packages only after the already published packages match the candidate archives.

## Verify the npm publication

After all three packages are published, pass the accepted candidate SHA, its main CI run ID and the downloaded archive directory to the verifier.

```bash
node tooling/release/sdk-publication.ts sdk-release "$candidate" "$run_id" sdk-publication.json
```

The verifier checks the candidate archives before reading the three exact versions from the public npm registry. It compares each download with npm's SHA-512 integrity and the candidate archive's SHA-256 digest. Attach the JSON report and the 1.0.0 tag to the release checklist. The tag must resolve to the accepted candidate commit.
