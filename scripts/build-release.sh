#!/bin/sh
# Builds the files a release publishes, into dist/:
#
#   livingroom-<version>-linux-<arch>.tar.gz   one per architecture
#   SHA256SUMS                                 a checksum for each bundle
#
# A bundle holds the server binary as "livingroom" and the built dashboard as
# "dashboard/". The updater on the device downloads the bundle that matches
# its architecture, checks it against SHA256SUMS, and unpacks exactly those
# two names, so the layout here and in server/internal/update must agree.
#
# Usage: scripts/build-release.sh [arch ...]
# The default is every Raspberry Pi the app runs on: arm64 for a 64-bit
# system and arm (ARMv7) for a 32-bit one.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

version=$(sh scripts/version.sh)
system=$(sh scripts/system-version.sh)
[ "$#" -gt 0 ] || set -- arm64 arm
out="$root/dist"
stage="$out/stage"

echo "Building Living Room Cloud $version, for the system of $system, for: $*"
rm -rf "$out"
mkdir -p "$stage"

# Warnings stay warnings. Create React App fails a build on them when CI is set.
CI=false REACT_APP_VERSION="$version" pnpm build
cp -R "$root/build" "$stage/dashboard"

for arch in "$@"; do
  echo "Building the server for linux/$arch"
  (
    cd "$root/server"
    CGO_ENABLED=0 GOOS=linux GOARCH="$arch" GOARM=7 go build \
      -trimpath \
      -ldflags "-s -w -X livingroom.cloud/server/internal/system.Version=$version -X livingroom.cloud/server/internal/update.SystemVersion=$system" \
      -o "$stage/livingroom" \
      ./cmd/livingroom
  )
  COPYFILE_DISABLE=1 tar -C "$stage" -czf "$out/livingroom-$version-linux-$arch.tar.gz" livingroom dashboard
  rm "$stage/livingroom"
done
rm -rf "$stage"

cd "$out"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum livingroom-*.tar.gz > SHA256SUMS
else
  shasum -a 256 livingroom-*.tar.gz > SHA256SUMS
fi
echo
cat SHA256SUMS
