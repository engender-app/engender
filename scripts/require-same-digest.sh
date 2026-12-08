#!/usr/bin/env bash
# Usage: require-same-digest.sh <what> <digest from the first build> <digest from the independent rebuild>
# The release workflow builds the web and demo bundles twice, on runners that
# share nothing, and the bundles are reproducible. Two digests that differ mean
# one build ran code the tag does not name, so nothing is published or
# deployed until someone has looked.
set -euo pipefail
what=${1:?usage: require-same-digest.sh <what> <digest> <digest>}
first=${2:-}
second=${3:-}
for digest in "$first" "$second"; do
  [[ "$digest" =~ ^[0-9a-f]{64}$ ]] || { echo "Not a SHA-256 digest for the $what: '$digest'" >&2; exit 1; }
done
if [[ "$first" != "$second" ]]; then
  {
    echo "The two independent builds of the $what differ. Nothing is published or deployed."
    echo "  package job (build-demo for the demo): $first"
    echo "  independent rebuild:                   $second"
    echo "One of them ran code the tag does not name, or the build stopped being reproducible."
  } >&2
  exit 1
fi
echo "Both independent builds of the $what: $first"
