# Dependency maintenance

The maintainers review the [production package advisory workflow](../../.github/workflows/production-advisories.yml) each working day. It checks the default branch daily and can be run on demand. A registry error also fails the check. Retry it and treat the result as unknown until the registry responds.

| Severity | Triage within | Remediate within |
| --- | --- | --- |
| Critical | 1 calendar day | 3 calendar days |
| High | 2 calendar days | 7 calendar days |
| Moderate | 5 calendar days | 14 calendar days |
| Low | 10 calendar days | 30 calendar days |

The deadlines start when the project first receives the advisory. During triage, identify affected supported revisions and deployments, the dependency path and the affected runtime behavior. Record the owner, due date and verification in a maintainer issue. Keep sensitive details in a private record.

Update the dependency, patch or replace it, or remove or disable the affected runtime functionality. When a permanent fix is unavailable, document and verify a mitigation by the deadline, then track the permanent fix with its own owner and due date. A mitigation leaves the existing moderate-or-higher release check in force.

Each month, review direct dependencies, the pinned toolchain and container base images for supported updates even when no advisory is open. Run the normal release checks on selected updates. The automated advisory check covers npm production packages from the lockfile. Maintainers use the release inventory to assess runtime components outside that graph and older supported builds.
