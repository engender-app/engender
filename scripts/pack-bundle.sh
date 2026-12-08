#!/usr/bin/env bash
# Usage: pack-bundle.sh <directory> <output .tar.gz>
# Every release bundle (web, source maps, demo) is packed here, so the package
# job and the independent rebuild produce the same bytes from the same tree.
# Every field tar records about the filesystem is sorted or flattened - names
# in order, no owner, one fixed timestamp - and gzip is told not to stamp the
# time either. Left to itself, tar writes the moment of the build into the
# archive and no two runs agree.
set -euo pipefail
directory=${1:?usage: pack-bundle.sh <directory> <output>}
output=${2:?usage: pack-bundle.sh <directory> <output>}
tar --create --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 --format=gnu \
  --directory="$directory" . | gzip --no-name --best > "$output"
