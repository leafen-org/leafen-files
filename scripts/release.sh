#!/bin/sh
# Makes a release's files from a tag: the package, signed, and its SHA-256.
#
#   LEAFEN=<path to leafen> KEY=<signing key file> ./scripts/release.sh v1.0.0
#
# The tag must be the manifest's version with a leading v, and the working
# tree clean at it, so the package is the one the tag's source builds (Leafen's
# list builds it again from the tag and compares). KEY is the key whose
# fingerprint the manifest names (developer.keyFingerprint); it is read here
# and never kept in the repository. The files go in dist/:
#   files-<version>.zip       the signed package, for "Install from file",
#                             a release's asset and Leafen's list
#   SHA256SUMS                its SHA-256
# Needs Leafen's command (`leafen`, or LEAFEN=<path>), Go 1.24 or later and git.
set -eu
cd "$(dirname "$0")/.."
tag=${1:?usage: release.sh <tag, such as v1.0.0>}
leafen=${LEAFEN:-leafen}
key=${KEY:?KEY names the signing key file}
version=$(node -e 'console.log(require("./leafen-service-app.json").version)')
slug=$(node -e 'console.log(require("./leafen-service-app.json").slug)')
if [ "$tag" != "v$version" ]; then
  echo "the tag $tag isn't the manifest's version v$version" >&2
  exit 1
fi
if [ "$(git rev-parse "$tag^{commit}")" != "$(git rev-parse HEAD)" ] || [ -n "$(git status --porcelain)" ]; then
  echo "check out $tag with nothing changed first" >&2
  exit 1
fi
mkdir -p dist
"$leafen" app build . -o "dist/$slug-$version.unsigned.zip"
"$leafen" app sign "dist/$slug-$version.unsigned.zip" --key "$key" -o "dist/$slug-$version.zip"
rm -f "dist/${slug:?}-${version:?}.unsigned.zip"
(cd dist && shasum -a 256 "$slug-$version.zip" > SHA256SUMS && cat SHA256SUMS)
