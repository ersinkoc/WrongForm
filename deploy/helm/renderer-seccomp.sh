renderer_seccomp_profile=${WRONGFORM_HELM_RENDERER_SECCOMP:-false}
case "$renderer_seccomp_profile" in
  true|false) ;;
  *) echo 'WRONGFORM_HELM_RENDERER_SECCOMP must be true or false.' >&2; exit 2 ;;
esac

# The kubelet reads Localhost profiles from this directory on each node.
install_renderer_seccomp_profile() (
  kind get nodes --name "$1" > "$state/seccomp-nodes"
  test -s "$state/seccomp-nodes"
  while IFS= read -r node; do
    docker exec -i "$node" sh -ec '
      mkdir -p /var/lib/kubelet/seccomp/profiles
      cat > /var/lib/kubelet/seccomp/profiles/wrongform-renderer.json
    ' < "$root/wrongform/files/renderer-seccomp.json"
  done < "$state/seccomp-nodes"
)
