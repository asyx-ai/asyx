#!/bin/sh
# Builds this module from its own folder: sh build.sh
# It uses the Go that go.mod names on its toolchain line (or GOTOOLCHAIN, when that is set; Go may fetch that version), vets and tests the
# module, then builds every package with the options of a program that people get. It writes nothing in the folder.
set -eu
cd "$(dirname "$0")"
export GOFLAGS= GOWORK=off CGO_ENABLED=0
echo "build.sh: $(go env GOVERSION); the README names the versions this module was checked with"
go vet ./...
go test ./...
go build -trimpath -ldflags="-s -w" ./...
echo "build.sh: vetted, tested and built"
