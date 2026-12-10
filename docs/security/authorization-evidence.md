# Operation-level authorization evidence

The CI workflow publishes `wrongform-authorization-evidence` from the default Docker Compose OpenAPI document and the PostgreSQL checks that passed in the same run. Each row gives the operation ID, method, path, shared authentication gate and links to named test cases by identifier. The case entries contain the repository-relative test file, title and tested scenario. [Decision record](../adr/1202-publish-operation-authorization-evidence.md)

An empty evidence list marks an operation without a mapped passing test. A nonempty list records the specific scenario described by its cases. Use the independent Phase 7 exit criteria when reviewing the coverage required for a release. [Phase 7 exit criteria](../specs/phases/phase-7-enterprise.md#4-çıkış-kapısı)

When adding a case, review the requests and assertions in its test, then record its exact file, title, scenario and operation IDs. Parameterized cases use the reported title for each relevant placement. PostgreSQL shards publish the identifiers of matched passing cases. The evidence job validates those identifiers and verifies that the operations exist in the packaged API. [Case catalogue](../../tooling/security/authorization-cases.ts) · [Evidence generator](../../tooling/security/authorization-evidence.ts)
