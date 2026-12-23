# ADR 1665 — Offer a renderer seccomp profile in Helm

Status: Accepted by the project owner

## Context

The bundled renderer did not start on hosted Kind. `RuntimeDefault` rejects the namespace calls Chromium's sandbox needs. ADR 0476 allowed a wider profile only for the disposable fixture. In Kind, Ubuntu's AppArmor restriction on unprivileged user namespaces also blocks the sandbox, because the node cannot load AppArmor profiles and its pods run unconfined.

## Decision

Add `renderer.seccompLocalhostProfile`, empty by default. When set, only the renderer container uses that node-local profile. The chart ships `files/renderer-seccomp.json`, which operators install on their nodes themselves.

Generate the file from the pinned Moby default. Resolve Moby's conditions for a container without capabilities, because Kubernetes runtimes ignore them, and allow `clone`, `setns`, `unshare` and `chroot`. Keep Chromium's sandbox, the non-root user, the empty capability set and the read-only root.

The hosted rehearsals may turn off the AppArmor restriction on their disposable runner when they test this profile. The rehearsal report records the profile that the renderer pod used.

## Consequences

Enabling the option exposes more kernel surface to the renderer container. Installations that leave it empty keep `RuntimeDefault`. The profile does not lift a node's AppArmor restriction; the renderer preflight reports whether Chromium can start. The derived file carries Moby's Apache License 2.0.
