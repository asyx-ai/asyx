#!/bin/bash
# Builds the asyx key helper for Windows: build-windows.sh <folder> [version]
# It writes <folder>/asyx-keys-win32-x64.exe and <folder>/asyx-keys-win32-arm64.exe. Go alone builds them, on any system, and the same
# sources, version and Go give the same programs. It refuses another Go than build.sh does; ASYX_KEYS_OTHER_TOOLS=1 builds anyway.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?usage: build-windows.sh <folder> [version]}; version=${2:-dev}
[[ $version =~ ^[0-9A-Za-z][0-9A-Za-z.+-]*$ ]] || { echo "build-windows.sh: not a version: $version" >&2; exit 2; }
want=$(sed -n 's/^GO_VERSION=//p' "$here/build.sh"); have=$(GOTOOLCHAIN=local go env GOVERSION)
if [[ $have != "$want" && ${ASYX_KEYS_OTHER_TOOLS:-} != 1 ]]; then echo "build-windows.sh: the helper is built with $want; this computer has $have." >&2; exit 3; fi
mkdir -p "$out"; out=$(cd "$out" && pwd)
for part in x64:amd64 arm64:arm64; do
  (cd "$here" && GOTOOLCHAIN=local GOWORK=off GOFLAGS= CGO_ENABLED=0 GOOS=windows GOARCH="${part#*:}" GOAMD64=v1 GOARM64=v8.0 GOEXPERIMENT= \
    go build -trimpath -buildvcs=false -ldflags "-s -w -buildid= -X main.version=$version" -o "$out/asyx-keys-win32-${part%%:*}.exe" .)
done
