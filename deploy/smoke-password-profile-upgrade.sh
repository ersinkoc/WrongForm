#!/bin/sh
set -eu

if [ "$#" -ne 2 ] || [ "$1" = "$2" ]; then
  printf 'Usage: %s READER_IMAGE WRITER_IMAGE\n' "$0" >&2
  exit 2
fi

run_profile() {
  image=$1
  shift
  docker run --rm --network none -i --entrypoint node "$image" --input-type=module -e '
    import assert from "node:assert/strict"
    import { readFileSync, realpathSync } from "node:fs"
    import { resolve } from "node:path"
    import { pathToFileURL } from "node:url"
    const cli = realpathSync("node_modules/@wrongform/cli")
    const kernel = await import(pathToFileURL(resolve(cli, "../kernel/dist/index.js")).href)
    const password = "Portable synthetic password fixture"
    const [operation, version] = process.argv.slice(1)
    if (operation === "write") {
      const encoded = await kernel.hashPassword(password)
      assert.equal(encoded.split("$")[1], version)
      process.stdout.write(encoded)
    } else {
      assert.equal(await kernel.verifyPasswordHash(password, readFileSync(0, "utf8")), true)
    }
  ' -- "$@"
}

legacy=$(run_profile "$1" write v1)
current=$(run_profile "$2" write v2)
printf '%s' "$legacy" | run_profile "$2" read
printf '%s' "$current" | run_profile "$1" read
printf '%s\n' 'Both password formats verified across the reader and writer images.'
