# WrongForm Helm chart

The chart uses an existing PostgreSQL database and either private object storage or a persistent volume claim. Provision the database with the WrongForm installation, application and platform roles before installing the release.

Create the Secret named by `installation.existingSecret` in the release namespace. Include `config.json` for the deployment settings and `installation-url` for the installation connection. When `api.browserSetup` is enabled, include the `setup-key` file. Set the public URL in `config.json` to the address used by the ingress or reverse proxy.

```sh
helm upgrade --install wrongform deploy/helm/wrongform \
  --namespace forms --create-namespace \
  --set image=registry.example.com/wrongform:version \
  --set installation.existingSecret=wrongform-installation \
  --wait
```

The API service listens on port 3000. Use the `wrongform-api` service for an ingress or reverse proxy. The worker has no public service.

The worker's readiness probe uses the Linux socket provided by current WrongForm images. Set `worker.readinessSocket=false` when running an earlier image that lacks the CLI option.

Current API images close reused HTTP connections during the Helm pre-stop interval. Set `api.gracefulDrain=false` when running an earlier image that lacks the `SIGUSR2` handler.

For filesystem storage, set `storage.existingClaim` to an existing claim and configure `/var/lib/wrongform-files` as the local storage root. The claim must support simultaneous access from the API and worker pods. Otherwise, configure a private object storage adapter in `config.json`.

To enable the renderer, set `renderer.enabled`, `renderer.image` and `renderer.existingSecret`. The renderer Secret contains a `token` file used by the renderer and worker. Each namespace has a single `renderer` Service at the origin allowed by WrongForm. Use a Kubernetes network plugin that enforces NetworkPolicy for the renderer's worker-only ingress rules.

Before a rolling upgrade, run `pnpm migration:lint` with the SQL files in the release delta. Use additive migrations for releases that overlap the previous version. The first nonblank line `-- wrongform:migration contract` marks a separate contract migration. Apply those migrations after all pods using the previous schema have drained.

Enable `api.autoscaling.enabled` or `worker.autoscaling.enabled` for CPU-based scaling. The cluster needs the Kubernetes resource metrics API. To let the worker scale on queue depth, also enable `worker.autoscaling.queueMetric.enabled` and configure the external metrics adapter with the named queue metric. The adapter should return the total number of ready jobs for this installation. The HPA targets `queueMetric.averageValue` jobs per worker.

The API disruption budget protects one ready pod by default. Configure `worker.disruptionBudget.enabled` or `renderer.disruptionBudget.enabled` to protect those workloads during voluntary eviction. Set their replica counts to allow the desired disruption.

For a private queue-depth scrape, enable `metrics.enabled`. The Secret named by `metrics.existingSecret` must contain a `token` key with a random 32-byte Base64URL token. Set `metrics.monitorNamespace` and `metrics.monitorPodLabels` to the scraper's namespace and pod labels. Then enable `metrics.serviceMonitor.enabled` if the cluster has the Prometheus Operator CRD. The metric adapter should take the maximum `wrongform_jobs_ready` value across API pods of the same installation.
