report_renderer_startup_logs() (
  for previous_container in false true; do
    kube logs deployment/wrongform-renderer -c renderer --previous="$previous_container" --tail=20 --request-timeout=5s 2>/dev/null |
      grep -Ex 'PDF renderer (could not complete (configuration|TLS configuration|Chromium sandbox startup|Chromium PDF self-check|Poppler raster self-check|HTTP listener startup)\.|could not start because Chromium found no usable sandbox\.|lost its Chromium process\.)' >&2 || true
  done
)
