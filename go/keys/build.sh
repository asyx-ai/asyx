#!/bin/bash
# Builds the asyx key helper for both kinds of Mac into one program: build.sh <folder> [version]
# It writes <folder>/asyx-keys, with an Apple-chip part (arm64) and an Intel part (x86_64, for a Mac with a T2 chip). The sources are
# copied first, so nothing is written beside them. The build names its tools and refuses others, so that the same sources and version
# give the same program; README.md says how to check that against the hash in a signed release file.
#   Go     go1.27.5
#   Xcode  27.2 (27B52), Swift 6.4.2, macOS SDK 27.2
# ASYX_KEYS_OTHER_TOOLS=1 builds with other versions anyway (the program is then not the one a release file names).
# ASYX_KEYS_CACHE: a folder for this build's own caches, for a build that shares nothing with an earlier one.
set -euo pipefail
GO_VERSION=go1.27.5
XCODE_VERSION="Xcode 27.2"
XCODE_BUILD="Build version 27B52"
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?usage: build.sh <folder> [version]}; version=${2:-dev}
[[ $version =~ ^[0-9A-Za-z][0-9A-Za-z.+-]*$ ]] || { echo "build.sh: not a version: $version" >&2; exit 2; }

have_go=$(GOTOOLCHAIN=local go env GOVERSION)
have_xcode=$(xcodebuild -version 2>/dev/null | tr '\n' ' ' | sed 's/ *$//')
if [[ $have_go != "$GO_VERSION" || $have_xcode != "$XCODE_VERSION $XCODE_BUILD" ]]; then
  echo "build.sh: the helper is built with $GO_VERSION and $XCODE_VERSION ($XCODE_BUILD); this Mac has $have_go and ${have_xcode:-no Xcode}." >&2
  [[ ${ASYX_KEYS_OTHER_TOOLS:-} == 1 ]] || exit 3
fi

mkdir -p "$out"; out=$(cd "$out" && pwd)
work=$(mktemp -d); trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT
cache=${ASYX_KEYS_CACHE:-$work/cache}
cp "$here"/go.mod "$here"/*.go "$here"/enclave.swift "$work/"
rm -f "$work"/*_test.go
mkdir -p "$cache/go" "$cache/mod" "$cache/swift"
sdk=$(xcrun --sdk macosx --show-sdk-path)
swiftlib="$(dirname "$(dirname "$(xcrun --find swiftc)")")/lib/swift/macosx"
export MACOSX_DEPLOYMENT_TARGET=13.0 SDKROOT="$sdk" ZERO_AR_DATE=1

part() { # part <Go arch> <clang arch>
  mkdir -p "$work/lib-$1"
  (cd "$work" && xcrun swiftc -O -parse-as-library -emit-library -static -module-name enclave -target "$2-apple-macos13.0" \
    -module-cache-path "$cache/swift" -file-prefix-map "$work=." enclave.swift -o "lib-$1/libenclave.a")
  (cd "$work" && GOCACHE="$cache/go" GOMODCACHE="$cache/mod" GOTOOLCHAIN=local GOWORK=off GOFLAGS= CGO_ENABLED=1 \
    GOOS=darwin GOARCH="$1" CC="clang -arch $2" CGO_CFLAGS="-O2" \
    CGO_LDFLAGS="-L$work/lib-$1 -L$sdk/usr/lib/swift -L$swiftlib" \
    go build -tags enclave -trimpath -buildvcs=false -ldflags "-s -w -buildid= -X main.version=$version" -o "$work/asyx-keys-$1" .)
}
part arm64 arm64
part amd64 x86_64
rm -f "$out/asyx-keys"
lipo -create "$work/asyx-keys-arm64" "$work/asyx-keys-amd64" -output "$out/asyx-keys"
