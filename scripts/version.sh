#!/bin/sh
# Prints the version of the build in this checkout.
#
# The git tag is the only place a version is written down. A release is the
# tag itself: v0.5.0 builds 0.5.0. Any other commit is the last tag plus how
# far past it the commit is: three commits after v0.5.0 builds
# 0.5.0+3.gabc1234. The part after "+" does not count when versions are
# compared, so such a build is not offered 0.5.0 as an update.
#
# VERSION in the environment wins. The release workflow sets it from the tag.
set -eu

if [ -n "${VERSION:-}" ]; then
  printf '%s\n' "${VERSION#v}"
  exit 0
fi

cd "$(dirname "$0")/.."
if described=$(git describe --tags --match 'v[0-9]*' 2>/dev/null); then
  printf '%s\n' "${described#v}" | sed -E 's/-([0-9]+)-g([0-9a-f]+)$/+\1.g\2/'
else
  printf '0.0.0+g%s\n' "$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
fi
