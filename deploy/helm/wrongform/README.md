# Deploy WrongForm with Helm

The chart runs separate API and worker deployments. It uses a PostgreSQL database you provision and can also deploy the PDF renderer.

## Install a release

Provision the WrongForm installation, application, and platform database roles. Create the release namespace, then create the Kubernetes Secret named by `installation.existingSecret` with these files.

| Secret key | Contents |
| --- | --- |
| `config.json` | Deployment settings, including the public URL served by your ingress or reverse proxy |
| `installation-url` | The installation PostgreSQL connection URL used for migrations |
| `setup-key` | The first-run key when `api.browserSetup` is enabled |

Set `image` to the WrongForm image you want to run. This example installs the release in the `forms` namespace.

```sh
helm upgrade --install wrongform deploy/helm/wrongform \
  --namespace forms --create-namespace \
  --set image=registry.example.com/wrongform:version \
  --set installation.existingSecret=wrongform-installation \
  --wait
```

Route browser traffic through your ingress or reverse proxy to `wrongform-api` on port 3000. The worker runs as an internal deployment. [Self-hosting guide](../../../docs/operations/self-hosting.md)

### Require verified PostgreSQL TLS

Set `installation.requireDatabaseTls=true` to enforce authenticated TLS in the API and worker. Add the PEM trust bundle under the `postgres-ca.crt` key of the installation Secret. The chart mounts it at `/var/lib/wrongform/postgres-ca.crt`. Give the installation, application, platform and any read or assigned database URLs the options `sslmode=verify-full&sslrootcert=/var/lib/wrongform/postgres-ca.crt`. Each database hostname must match its server certificate. [PostgreSQL certificate verification](https://www.postgresql.org/docs/current/libpq-ssl.html)

## Storage and PDF rendering

For local file storage, set `storage.existingClaim` to a persistent volume claim that accepts simultaneous access from API and worker pods. Set the local storage root to `/var/lib/wrongform-files`. For private object storage, configure the storage adapter in `config.json`.

To deploy the PDF renderer, set `renderer.enabled`, `renderer.image`, and `renderer.existingSecret`. Store the shared bearer token under the `token` key in that Secret. The chart provisions the `renderer` Service for worker requests. Use a Kubernetes network plugin that enforces the renderer's worker-only ingress policy.

The renderer's startup probe checks `/healthz` every five seconds for up to twelve attempts. Before opening the HTTP listener, sandboxed Chromium renders a synthetic PDF and Poppler rasterizes it. The startup log identifies the failed stage if either check fails. The pod enters Service routing when it becomes ready. Once the startup probe succeeds, the regular readiness and liveness probes take over. [Kubernetes startup probes](https://kubernetes.io/docs/concepts/workloads/pods/probes/#startup-probe)

### Allow the Chromium sandbox on restricted nodes

The renderer needs to create user namespaces for Chromium's sandbox. Some container runtimes reject this under `RuntimeDefault`, and the renderer log then reports `no usable sandbox`. The chart includes a profile for this case. Compared with a default profile it also allows `clone`, `setns`, `unshare` and `chroot`, which exposes more of the kernel to the renderer container. Chromium's sandbox stays on.

Copy `files/renderer-seccomp.json` to `/var/lib/kubelet/seccomp/profiles/wrongform-renderer.json` on every node that can run the renderer, including nodes added later. Use the seccomp directory under your kubelet root if it differs. Then set:

```yaml
renderer:
  seccompLocalhostProfile: profiles/wrongform-renderer.json
```

The setting applies only to the renderer container and is empty by default. A pod scheduled on a node without the file fails to start. Ubuntu 23.10 and later can also block user namespaces for processes without an AppArmor profile. The seccomp profile does not change that, so run the renderer preflight on the target nodes. [Localhost profiles](https://kubernetes.io/docs/tutorials/security/seccomp/) · [Profile decision](../../../docs/adr/1665-offer-a-renderer-seccomp-profile-in-helm.md)

### Enable verified renderer HTTPS

Set `renderer.tls.enabled=true` with the renderer enabled. Provide a serving Secret under `renderer.tls.certificateSecret` with `tls.crt` and `tls.key`. The certificate must cover `renderer`. Provide the PEM trust bundle under `ca.crt` in `renderer.tls.caSecret`. The worker and the renderer health probes verify the certificate using that bundle. Only the renderer mounts the serving key.

Restart the renderer and worker when replacing their mounted TLS inputs. If the CA changes, distribute a bundle that trusts both CAs before replacing the serving certificate, then drop the old CA after the rollout. Both workloads must switch protocols when first enabling TLS on an existing HTTP deployment. Plan that change for a maintenance window so queued rendering can resume after the workers and renderer agree on HTTPS.

### Use an external private PDF renderer

Run the production renderer on a private host that supports its Chromium
sandbox. Configure HTTPS with the renderer's private IPv4 address in
the server certificate's subject alternative name. Create the renderer
token and CA Secrets in the Helm release namespace. Use a Kubernetes
network plugin that enforces NetworkPolicy. Keep the existing worker
egress rules for PostgreSQL and other approved installation services.
[Kubernetes NetworkPolicy requirements](https://kubernetes.io/docs/concepts/services-networking/network-policies/)

```yaml
api:
  egress:
    enabled: true
worker:
  egress:
    enabled: true
renderer:
  external:
    enabled: true
    address: "10.20.30.40"
    port: 443
  existingSecret: wrongform-renderer
  tls:
    caSecret: wrongform-renderer-ca
```

Keep the API and worker egress rules needed for the database and other
approved services. The worker receives the `token` and `ca.crt` entries
from those Secrets.
The chart adds the specified IP and TCP port to worker egress. The API
can queue authorized PDF jobs and pass private previews to the worker through
the tenant's PostgreSQL database. [ADR 1585](../../../docs/adr/1585-restore-document-previews-on-helm.md)

## Restrict API and worker egress

Set `api.egress.enabled` and `worker.egress.enabled` independently. An enabled role can reach peers and ports in its `egress.rules`. When the chart's renderer is enabled, the worker can also reach the renderer in the same release on TCP 3000. An enabled role with an empty list and no automatic renderer connection denies egress by default.

This example permits cluster DNS and a PostgreSQL host for both application roles. Replace the DNS labels and example address with those of your deployment. Add rules for enabled integrations before upgrading a live release. [Network connection inventory](../../../docs/operations/network-connections.md)

```yaml
api:
  egress:
    enabled: true
    rules: &database-and-dns
      - to:
          - namespaceSelector:
              matchLabels:
                kubernetes.io/metadata.name: kube-system
            podSelector:
              matchLabels:
                k8s-app: kube-dns
        ports:
          - { protocol: UDP, port: 53 }
          - { protocol: TCP, port: 53 }
      - to:
          - ipBlock:
              cidr: 192.0.2.10/32
        ports:
          - { protocol: TCP, port: 5432 }
worker:
  egress:
    enabled: true
    rules: *database-and-dns
```

Use a cluster network plugin that supports Kubernetes NetworkPolicy. Policies are additive. Review any other policy selecting the application pods, and verify DNS and service paths on the deployed cluster. For dynamic provider addresses, use your deployment's egress gateway or DNS-aware network policy. [Kubernetes NetworkPolicy behavior](https://kubernetes.io/docs/concepts/services-networking/network-policies/)

## Roll out an update

Check the release's SQL files with `pnpm migration:lint` before an upgrade. Use additive migrations for a release that overlaps the previous version. A separate migration can start with `-- wrongform:migration contract` on its first nonblank line. Apply a contract migration after the previous pods have drained.

The API uses a pre-stop drain period, and the worker reports readiness through a Linux socket. For older images, set `api.gracefulDrain=false` if the API lacks the `SIGUSR2` handler and `worker.readinessSocket=false` if the worker lacks the readiness socket option.

The default API disruption budget protects one ready pod. Set `worker.disruptionBudget.enabled` or `renderer.disruptionBudget.enabled` to protect those deployments during voluntary eviction. Choose replica counts that allow the required availability during maintenance.

When a first-party plugin changes version, prepare a separate candidate
Secret from the existing installation configuration and the two image
locks. In a checkout with the workspace dependencies installed, run:

```sh
docker run --rm --network none --entrypoint cat "$previous_image" /opt/wrongform/wrongform.plugins.lock.json > previous.lock.json
docker run --rm --network none --entrypoint cat "$candidate_image" /opt/wrongform/wrongform.plugins.lock.json > candidate.lock.json
node tooling/release/helm-plugin-upgrade.ts config.json previous.lock.json candidate.lock.json candidate-config.json
```

The command writes a new private file. It updates installed first-party
versions when their identity and permission sets match, and stops if an
installed plugin needs a different approval or package. Create a new
installation Secret with `candidate-config.json` as its `config.json` and
the existing `installation-url`. Set `installation.existingSecret` to that
Secret in the same Helm upgrade that changes the image. Keep the old
Secret for the previous pods and for rollback.

## Rehearse the upgrade in Kind

The rehearsal checks the admitted deployment templates with browser setup, private metrics, PostgreSQL TLS and renderer HTTPS enabled. Kubernetes dry-run verifies the options together before the upgrade starts. The rehearsal compares the live Pod Secret mounts on both sides of the upgrade. [Kubernetes dry-run](https://kubernetes.io/docs/reference/using-api/api-concepts/#dry-run)

Use Docker, Kind, kubectl, Helm 3, jq, OpenSSL and the workspace Node.js
and pnpm versions. Install the workspace dependencies. Load both application
images and `postgres:19-alpine` into Docker before running the rehearsal.
Use distinct image references. Both images must support the standard chart
readiness and drain settings.

```sh
kind create cluster --name wrongform-upgrade
sh deploy/helm/check-upgrade.sh wrongform-upgrade \
  wrongform:previous wrongform:candidate > helm-upgrade.json
```

The script creates a disposable namespace in the selected Kind cluster and loads both application images into its nodes. It publishes a synthetic form and records a response using the previous version. The probe tracks requests for `/readyz` and the HTML login document through the Kubernetes Service while the chart rolls forward and the old pods exit.

The rehearsal verifies two ready API pods and one ready worker on each side of the upgrade. Their runtime image IDs must match the corresponding bootstrap or probe container. After the candidate is ready, the probe checks the saved publication and response and submits a second response through the same link.

Before and after the upgrade, the rehearsal checks that API and worker pods mount only the expected installation Secret files and that the mounts are read-only. In the split-workload rehearsal, only the worker and renderer may mount the renderer token. The check inspects Pod specifications and leaves Secret values unread. The JSON report records the names and roles of the pods that passed. The release checker matches them to the observed rollout pods.

For the split-workload document rehearsal, load a renderer image into Docker and provide it as the fourth argument. Run this mode on a single-node Kind cluster with a default storage class so the API and worker can share the fixture's volume. The runtime on that node must support the renderer image's Chromium sandbox.

Use the renderer preflight to check that cluster and image before the full rehearsal.

```sh
sh deploy/helm/check-renderer.sh wrongform-upgrade wrongform-renderer:candidate
```

The preflight loads the local production renderer image and runs its bundled startup command in the chart's workload. It uses a temporary namespace with the restricted Pod Security Standard, waits for the sandboxed PDF and PNG startup checks, and cleans up the fixture. The `no usable sandbox` diagnostic means Chromium could not initialize its sandbox on the selected node. `RuntimeDefault` is supplied by the node's container runtime and can vary across environments. [Kubernetes seccomp reference](https://kubernetes.io/docs/reference/node/seccomp/) · [Renderer preflight decision](../../../docs/adr/1653-preflight-the-helm-renderer.md)

Set `WRONGFORM_HELM_RENDERER_SECCOMP=true` for the preflight or the full rehearsal to install the chart's seccomp profile on the Kind nodes and enable it for the renderer. On an Ubuntu host with `kernel.apparmor_restrict_unprivileged_userns=1`, Chromium still cannot start in Kind because its pods run without an AppArmor profile. The hosted workflows turn that setting off on their disposable runner when `renderer_seccomp` is selected.

To check the GitHub-hosted Linux runner, run **Helm renderer preflight**
with the ID of a successful main CI push containing **wrongform-tested-images**.
The workflow loads the verified archive and uses the chart at that commit.
The job log records the renderer configuration and runtime details. The
preflight covers renderer startup. The registry-digest upgrade and document
journey run separately. [Hosted preflight decision](../../../docs/adr/1657-preflight-the-ci-renderer-on-hosted-kind.md)

```sh
gh workflow run helm-renderer-preflight.yml --ref main -f ci_run="$run_id" -f renderer_seccomp=true
```

Use the same renderer image for the full rehearsal.

```sh
sh deploy/helm/check-upgrade.sh wrongform-upgrade \
  wrongform:previous wrongform:candidate wrongform-renderer:candidate
```

The probe checks anonymous request denial, an authenticated draft PNG preview, and a response PDF produced by the worker. It checks both authenticated flows and reports observed HTTP and job states if either fails. Generation and previews require an enabled renderer and the bundled PDF provider to be active for the organization. The API hands previews to the worker after authorization and waits for the private result. [Queue routing](../../../docs/adr/1594-queue-pdfs-from-split-api.md) · [Preview routing](../../../docs/adr/1585-restore-document-previews-on-helm.md) · [Failure report](../../../docs/adr/1596-observe-both-helm-document-checks.md)

The document probe waits up to 75 seconds for the renderer rollout. If the renderer is unready, the rehearsal reports recognized startup stages and still runs both document requests for diagnosis. A renderer startup timeout fails the rehearsal. [Renderer startup diagnosis](../../../docs/adr/1645-wait-for-renderer-before-helm-document-probes.md)

Set `WRONGFORM_HELM_RENDERER_TLS=true` on both the rehearsal and the local evidence verifier to run the split-workload check over verified HTTPS. The rehearsal creates its own short-lived CA and serving certificate in the disposable namespace. Its report records the selected TLS mode and verifies the Secret projections for the worker and renderer.

For a release rehearsal, pull the previous and candidate images by full registry digest before running the script. Transfer the tested application image from the candidate's main CI artifact to the release registry. Use the resulting registry digest for the candidate. Pass the same digest references to the rehearsal and the verifier.

```sh
docker pull "$previous_image"
docker pull "$candidate_image"
sh deploy/helm/check-upgrade.sh wrongform-upgrade \
  "$previous_image" "$candidate_image" > helm-upgrade.json
node tooling/release/helm-upgrade-evidence.ts helm-upgrade.json \
  "$previous_image" "$candidate_image" "$(git rev-parse HEAD)"
```

The report records the requested references, the image IDs and the temporary names used to load those images into Kind. The cluster uses the imported images throughout the rehearsal.

The JSON report records both deployments' pod identities, local image IDs, Kubernetes runtime IDs, available repository digests and revision labels, request counts, added core migrations, and data checks. It also records the candidate configuration digest from the archive imported into Kind. The release checker compares it with the verified CI archive. Keep the report and verification output with the baseline and candidate release digests. The script removes its namespace when it exits.

On GitHub Actions, use **Helm upgrade rehearsal** to run this check in a
disposable Kind cluster. Supply both published application image digests
and the full commit SHA for the candidate if it differs from the current
`main` commit. The runner needs pull access to both references.
When supplying a renderer image, select `renderer_tls` to run the document rehearsal over verified HTTPS.
Select `renderer_seccomp` to use the chart's renderer seccomp profile.
The rehearsal prepares a separate candidate configuration from the baseline
configuration and both image locks. Candidate and previous pods mount their
respective Secrets during the rollout.

```sh
gh workflow run helm-upgrade.yml --ref main \
  -f previous_image="$previous_image" -f candidate_image="$candidate_image" \
  -f renderer_image="$renderer_image" -f candidate="$(git rev-parse HEAD)" \
  -f renderer_seccomp=true
```

Attach `helm-upgrade.json` and `verification.json` from the
`wrongform-helm-upgrade` artifact to the release. The workflow only passes
when the candidate revision, repository digests, pod identities, availability
checks and application data checks all verify. Supply the candidate renderer
registry digest for the document rehearsal. Release readiness matches its
configuration digest with the renderer in the candidate's tested CI archive.

## Scale and monitor the release

Enable `api.autoscaling.enabled` or `worker.autoscaling.enabled` to scale on CPU usage. The cluster must provide the Kubernetes resource metrics API. To scale workers on pending jobs, enable `worker.autoscaling.queueMetric.enabled` and configure the external metrics adapter to return the total ready job count for this installation. The HPA targets `queueMetric.averageValue` jobs per worker.

For authenticated collection of queue metrics, enable `metrics.enabled`. The Secret named by `metrics.existingSecret` must provide a random 32-byte Base64URL token under `token`. Set `metrics.monitorNamespace` and `metrics.monitorPodLabels` to the scraper's namespace and pod labels. Enable `metrics.serviceMonitor.enabled` when the Prometheus Operator CRD is installed. Aggregate `wrongform_jobs_ready` across API pods of the same installation using the maximum value.
