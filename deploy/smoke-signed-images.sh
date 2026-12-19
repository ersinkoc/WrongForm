#!/bin/sh
set -eu

if [ "$#" -lt 3 ] || [ "$#" -gt 6 ] || [ "$1" = "$2" ]; then
  printf 'Usage: %s APPLICATION_IMAGE PDF_RENDERER_IMAGE CYCLONEDX_FILE [CANDIDATE_COMMIT] [REPORT_JSON] [ARCHIVE_EXPORT_GZIP]\n' "$0" >&2
  exit 2
fi

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
app_image=$1
renderer_image=$2
candidate=${4-}
report=${5-}
archive_export=${6-}
if [ -n "$archive_export" ]; then
  case "$archive_export" in
    /*) ;;
    *) printf '%s\n' 'The image archive export path must be absolute.' >&2; exit 2 ;;
  esac
  if [ -z "$report" ] || [ -e "$archive_export" ]; then
    printf '%s\n' 'Provide a rehearsal report and a new path for the image archive export.' >&2
    exit 2
  fi
fi
if [ -n "$report" ]; then
  if [ -z "$candidate" ]; then
    printf '%s\n' 'A rehearsal report requires the candidate commit.' >&2
    exit 2
  fi
  case "$report" in /*) ;; *) report=$PWD/$report ;; esac
  app_id=$(docker image inspect --format '{{.Id}}' -- "$app_image")
  renderer_id=$(docker image inspect --format '{{.Id}}' -- "$renderer_image")
fi
case "$3" in
  /*) sbom=$3 ;;
  *) sbom=$PWD/$3 ;;
esac
for image in "$app_image" "$renderer_image"; do
  docker run --rm --init --network none -i --entrypoint node "$image" --input-type=module < "$directory/check-runtime-package.mjs"
done

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
umask 077

COSIGN_PASSWORD=$(openssl rand -base64 32)
export COSIGN_PASSWORD
cosign generate-key-pair
set -- --sbom "$sbom"
if [ -n "$candidate" ]; then set -- "$@" --candidate "$candidate"; fi
"$directory/sign-images.sh" "$@" cosign.key cosign.pub archive "$app_image" "$renderer_image"
if "$directory/sign-images.sh" cosign.key cosign.pub archive "$app_image" "$renderer_image" > existing-archive.log 2>&1; then
  printf '%s\n' 'Signing accepted an existing destination.' >&2
  exit 1
fi
grep -q '^Output already exists:' existing-archive.log
set -- wrongform-images.sha256 wrongform-images.sigstore.json wrongform-images.tar wrongform-runtime.cdx.json
if [ -n "$candidate" ]; then set -- wrongform-images.candidate.json "$@"; fi
test "$(LC_ALL=C ls -A archive)" = "$(printf '%s\n' "$@")"
cmp -s "$sbom" archive/wrongform-runtime.cdx.json

cosign generate-key-pair --output-key-prefix unrelated-key
if "$directory/sign-images.sh" --sbom "$sbom" cosign.key unrelated-key.pub rejected "$app_image" "$renderer_image" > wrong-key.log 2>&1; then
  printf '%s\n' 'Signing accepted the wrong trusted public key.' >&2
  exit 1
fi
test ! -e rejected
if find . -maxdepth 1 -type d -name '.wrongform-images.*' | grep -q .; then
  printf '%s\n' 'Signing left a staging directory.' >&2
  exit 1
fi

cosign signing-config create --out offline-signing.json

mkdir unrelated legacy
(
  cd unrelated
  printf '%s\n' 'Synthetic archive fixture' > wrongform-images.tar
  cp wrongform-images.tar alternate.tar
  sha256sum alternate.tar > wrongform-images.sha256
  cosign sign-blob --key ../cosign.key --signing-config ../offline-signing.json \
    --bundle wrongform-images.sigstore.json wrongform-images.sha256
)
(
  cd legacy
  printf '%s\n' 'Synthetic archive-only fixture' > wrongform-images.tar
  sha256sum wrongform-images.tar > wrongform-images.sha256
  cosign sign-blob --key ../cosign.key --signing-config ../offline-signing.json \
    --bundle wrongform-images.sigstore.json wrongform-images.sha256
)
unset COSIGN_PASSWORD

verify_archive() {
  "$directory/verify-signed-images.sh" "$work/cosign.pub" "$1"
}

require_rejection() {
  if verify_archive "$1" > "$2-rejection.log" 2>&1; then
    printf 'Archive verification accepted %s.\n' "$2" >&2
    exit 1
  fi
}

verify_archive archive
"$directory/verify-signed-images.sh" --require-sbom "$work/cosign.pub" archive
if [ -n "$candidate" ]; then
  "$directory/verify-signed-images.sh" --candidate "$candidate" "$work/cosign.pub" archive
  wrong_candidate=$(printf '%040d' 0)
  if [ "$candidate" = "$wrong_candidate" ]; then wrong_candidate=$(printf '%040d' 1); fi
  if "$directory/verify-signed-images.sh" --candidate "$wrong_candidate" "$work/cosign.pub" archive > wrong-candidate.log 2>&1; then
    printf '%s\n' 'Archive verification accepted the wrong source revision.' >&2
    exit 1
  fi
fi
verify_archive legacy
if "$directory/verify-signed-images.sh" --require-sbom "$work/cosign.pub" legacy > legacy-rejection.log 2>&1; then
  printf '%s\n' 'Release verification accepted an archive without an SBOM.' >&2
  exit 1
fi
require_rejection unrelated unrelated-filename

cd archive
if [ -n "$candidate" ]; then
  mv wrongform-images.candidate.json original-candidate.json
  if "$directory/verify-signed-images.sh" --candidate "$candidate" "$work/cosign.pub" . > missing-candidate.log 2>&1; then
    printf '%s\n' 'Archive verification accepted missing candidate metadata.' >&2
    exit 1
  fi
  jq '.renderer = .application' original-candidate.json > wrongform-images.candidate.json
  require_rejection . modified-candidate
  mv original-candidate.json wrongform-images.candidate.json
fi
cp wrongform-images.sigstore.json original.sigstore.json
cp ../unrelated/wrongform-images.sigstore.json wrongform-images.sigstore.json
require_rejection . unrelated-bundle
mv original.sigstore.json wrongform-images.sigstore.json

cp wrongform-images.sha256 original.sha256
printf '\n' >> wrongform-images.sha256
require_rejection . modified-manifest
mv original.sha256 wrongform-images.sha256

mv wrongform-runtime.cdx.json original.cdx.json
require_rejection . missing-sbom
cp original.cdx.json wrongform-runtime.cdx.json
printf '\n' >> wrongform-runtime.cdx.json
require_rejection . modified-sbom
cp wrongform-images.sha256 original.sha256
sha256sum wrongform-images.tar wrongform-runtime.cdx.json > wrongform-images.sha256
require_rejection . resealed-digest
mv original.sha256 wrongform-images.sha256
mv original.cdx.json wrongform-runtime.cdx.json
verify_archive .

read_descriptor() {
  tar -xOf wrongform-images.tar --occurrence=1 -- "blobs/sha256/${1#sha256:}" > "$2"
  printf '%s  %s\n' "${1#sha256:}" "$2" | sha256sum --strict --check --status -
}

record_configuration_link() (
  image=$1
  image_id=$2
  component=$3
  configuration=$(jq -er --arg component "$component" '.[$component]' wrongform-images.candidate.json)
  if [ "$image_id" = "$configuration" ]; then
    printf 'null\n'
    exit 0
  fi

  read_descriptor "$image_id" "$work/root-descriptor.json"
  root_type=$(jq -er 'select(.schemaVersion == 2) | .mediaType' "$work/root-descriptor.json")
  manifest=$work/root-descriptor.json
  case "$root_type" in
    application/vnd.oci.image.index.v1+json|application/vnd.docker.distribution.manifest.list.v2+json)
      platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' -- "$image")
      manifest_id=$(docker image inspect --platform "$platform" --format '{{.Id}}' -- "$image")
      manifest=$work/platform-manifest.json
      read_descriptor "$manifest_id" "$manifest"
      manifest_type=$(jq -er '.mediaType' "$manifest")
      jq -e --arg digest "$manifest_id" --arg mediaType "$manifest_type" \
        'any(.manifests[]; .digest == $digest and .mediaType == $mediaType)' "$work/root-descriptor.json" > /dev/null
      ;;
  esac

  jq -e --arg digest "$configuration" '
    .schemaVersion == 2 and
    (.mediaType == "application/vnd.oci.image.manifest.v1+json" or
      .mediaType == "application/vnd.docker.distribution.manifest.v2+json") and .config.digest == $digest
  ' "$manifest" > /dev/null
  if [ "$manifest" = "$work/root-descriptor.json" ]; then
    jq -n --rawfile manifest "$manifest" '{manifest: $manifest}'
  else
    jq -n --rawfile manifest "$manifest" --rawfile index "$work/root-descriptor.json" '{manifest: $manifest, index: $index}'
  fi
)

if [ -n "$report" ]; then
  test "$app_id" = "$(docker image inspect --format '{{.Id}}' -- "$app_image")"
  test "$renderer_id" = "$(docker image inspect --format '{{.Id}}' -- "$renderer_image")"
  archive_sha=$(awk '$2 == "wrongform-images.tar" {print $1}' wrongform-images.sha256)
  sbom_sha=$(awk '$2 == "wrongform-runtime.cdx.json" {print $1}' wrongform-images.sha256)
  record_configuration_link "$app_image" "$app_id" application > "$work/application-descriptor.json"
  record_configuration_link "$renderer_image" "$renderer_id" renderer > "$work/renderer-descriptor.json"
fi

if [ -n "$archive_export" ]; then archive_size=$(wc -c < wrongform-images.tar); fi
printf '\n' >> wrongform-images.tar
require_rejection . modified-archive
if [ -n "$archive_export" ]; then
  truncate -s "$archive_size" wrongform-images.tar
  printf '%s  %s\n' "$archive_sha" wrongform-images.tar | sha256sum --strict --check --status
  (set -C; gzip -1 -c wrongform-images.tar > "$archive_export")
fi

if [ -n "$report" ]; then
  jq -e --arg application "$app_id" --arg renderer "$renderer_id" --arg archiveSha256 "$archive_sha" --arg sbomSha256 "$sbom_sha" \
    --slurpfile applicationDescriptor "$work/application-descriptor.json" --slurpfile rendererDescriptor "$work/renderer-descriptor.json" '
    {version, revision, archiveSha256: $archiveSha256, sbomSha256: $sbomSha256,
      images: {application: $application, renderer: $renderer},
      configurationDigests: {application, renderer},
      imageDescriptors: {application: $applicationDescriptor[0], renderer: $rendererDescriptor[0]}}
  ' wrongform-images.candidate.json > "$report"
fi
printf '%s\n' 'Signed application, PDF renderer and SBOM verified. All invalid cases were rejected.'
