#!/usr/bin/env bash
# Puts back every changed PNG and WebP in the checkout given as $1 that a
# reshoot drew the same, within 1% per pixel, as the committed copy. Two
# renders of an unchanged screen can differ in antialiasing or encoder bytes,
# and that noise must not become a commit. Needs ImageMagick's `compare`.
set -euo pipefail
cd "$1"
committed=$(mktemp)
trap 'rm -f "$committed"' EXIT
git diff --name-only -z --diff-filter=M -- '*.png' '*.webp' | while IFS= read -r -d '' image; do
  git show "HEAD:$image" > "$committed"
  # Exit 0 means no pixel differs beyond the fuzz; 1 differs; 2 failed to read.
  if compare -metric AE -fuzz 1% "$committed" "$image" null: 2>/dev/null; then
    git checkout -- "$image"
  else
    echo "changed: $image"
  fi
done
