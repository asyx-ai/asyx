#!/bin/bash
# The helper's tests: test.sh       the message form, the four operations and each refusal, with a chip of the tests' own
#                     test.sh chip  also one real run with this Mac's Secure Enclave (a key in a temporary folder, removed at the end)
#                     test.sh build also the build of both kinds of Mac, twice, giving the same program once signatures are removed
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d); trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT
# Keys are kept in files for every test (FORM.md); the real run builds its helper in the test itself, the one key it makes on purpose.
export GOTOOLCHAIN=local GOWORK=off GOFLAGS= ASYX_KEYS_IN_FILES=1
cd "$here"
go vet ./...
for arch in amd64 arm64; do GOOS=windows GOARCH=$arch go vet ./...; done # Windows' own part, which README.md says how to run there
go test -count=1 ./...
case ${1:-} in
  chip)
    sdk=$(xcrun --sdk macosx --show-sdk-path)
    arch=$(uname -m)
    mkdir -p "$work/lib"
    MACOSX_DEPLOYMENT_TARGET=13.0 SDKROOT="$sdk" xcrun swiftc -O -parse-as-library -emit-library -static -module-name enclave \
      -target "$arch-apple-macos13.0" -module-cache-path "$work/swift" enclave.swift -o "$work/lib/libenclave.a"
    ASYX_KEYS_CHIP_TEST=1 MACOSX_DEPLOYMENT_TARGET=13.0 CGO_ENABLED=1 \
      CGO_LDFLAGS="-L$work/lib -L$sdk/usr/lib/swift -L$(dirname "$(dirname "$(xcrun --find swiftc)")")/lib/swift/macosx" \
      go test -count=1 -tags enclave -run 'TestRealChipOnThisMac' -v ./... ;;
  build)
    for n in 1 2; do
      ASYX_KEYS_CACHE="$work/cache-$n" "$here/build.sh" "$work/out-$n" 0.0.0-test
      cp "$work/out-$n/asyx-keys" "$work/bare-$n"; codesign --remove-signature "$work/bare-$n"
    done
    lipo "$work/out-1/asyx-keys" -verify_arch arm64 x86_64
    a=$(shasum -a 256 "$work/bare-1" | cut -d' ' -f1); b=$(shasum -a 256 "$work/bare-2" | cut -d' ' -f1)
    [[ $a == "$b" ]] || { echo "two builds differ: $a $b" >&2; exit 1; }
    echo "two builds give $a once signatures are removed" ;;
  '') ;;
  *) echo "usage: test.sh [chip|build]" >&2; exit 2 ;;
esac
