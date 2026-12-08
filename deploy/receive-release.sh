#!/usr/bin/env bash
set -euo pipefail
umask 022

# `demo sha256:<digest>` uploads the public demo to its own root, as the same
# account; `sha256:<digest>` alone is the Journal, as before. The mode is only
# a path choice here, the command is checked in full once the upload is in.
base=/home/journal
if [[ "${SSH_ORIGINAL_COMMAND:-}" == demo\ * ]]; then
  base=/srv/engender-demo
fi
cd "$base"
exec 9>.deploy.lock
flock -w 120 9
upload=$(mktemp -d .incoming-XXXXXXXX)
trap 'rm -rf "$upload"' EXIT

# This host also runs other services, so an upload must not be able to fill
# its disk or its inodes. The 1.3.2 web bundle is 25 MB packed, 37 MB and
# 1090 entries unpacked; the limits are about 4, 7 and 9 times that.
max_upload=$((100 * 1024 * 1024))
max_unpacked=$((256 * 1024 * 1024))
max_members=10000
head -c $((max_upload + 1)) > "$upload/archive.tar.gz"
if (( $(stat -c %s "$upload/archive.tar.gz") > max_upload )); then
  echo "Refused: the upload is larger than $max_upload bytes" >&2
  exit 1
fi

# The digest the build job recorded arrives with the upload (the CI side runs
# `ssh ... sha256:<digest>`; a forced command sees it as SSH_ORIGINAL_COMMAND).
# The archive is the web or demo bundle itself, so this is the same hash.
if [[ ! "${SSH_ORIGINAL_COMMAND:-}" =~ ^(demo\ )?sha256:([0-9a-f]{64})$ ]]; then
  echo 'Upload must name the expected sha256 digest' >&2
  exit 1
fi
mode=${BASH_REMATCH[1]:+demo}
expected=${BASH_REMATCH[2]}
actual=$(sha256sum "$upload/archive.tar.gz" | cut -d' ' -f1)
if [[ "$actual" != "$expected" ]]; then
  echo "Archive digest $actual is not the expected digest $expected" >&2
  exit 1
fi

mkdir "$upload/build"
python3 - "$upload" "$max_unpacked" "$max_members" <<'PY'
from pathlib import Path, PurePosixPath
import sys
import tarfile

directory = Path(sys.argv[1])
max_unpacked = int(sys.argv[2])
max_members = int(sys.argv[3])
# What a web build holds at its top level besides plain files. Anything else,
# scripts/ for one, is not part of the bundle and is refused. A new build
# directory has to be added here when the receiver is reinstalled.
BUNDLE_DIRECTORIES = {'_app', 'fonts', 'icons', 'pdf-fonts', 'tesseract'}
with tarfile.open(directory / 'archive.tar.gz') as archive:
    members = archive.getmembers()
    if len(members) > max_members:
        raise SystemExit(f'Refused: the archive holds more than {max_members} entries')
    if sum(member.size for member in members) > max_unpacked:
        raise SystemExit(f'Refused: the archive unpacks to more than {max_unpacked} bytes')
    for member in members:
        path = PurePosixPath(member.name)
        if not (member.isfile() or member.isdir()):
            raise ValueError('Deployment archive must contain only regular files and directories')
        if path.is_absolute() or '..' in path.parts:
            raise ValueError('Deployment archive must stay inside the release directory')
        parts = [part for part in path.parts if part != '.']
        if len(parts) > 1 and parts[0] not in BUNDLE_DIRECTORIES:
            raise ValueError('Deployment archive must contain only the web bundle')
    archive.extractall(directory / 'build', filter='data')
PY

if [[ "$mode" == demo ]]; then
  # The demo is a plain directory behind a symlink. It never reaches the
  # Journal's release tool or its home directory.
  version=$(python3 - "$upload/build" <<'PY'
import json, re, sys
from pathlib import Path
build = Path(sys.argv[1])
for required in ('index.html', 'release.json'):
    if not (build / required).is_file():
        raise SystemExit(f'Demo bundle misses {required}')
version = json.loads((build / 'release.json').read_text())['version']
if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version):
    raise SystemExit(f'Demo bundle has an invalid version: {version}')
print(version)
PY
)
  name="$version-${expected:0:12}"
  release="$base/releases/$name"
  previous=$(readlink current 2>/dev/null || true)
  if [[ "$previous" == "$release" ]]; then
    echo 'Release already active'
    exit 0
  fi
  # A directory of this name holds these bytes: the name carries the digest,
  # and mv puts it there whole. One that a failed switch left behind is reused.
  if [[ ! -e "$release" ]]; then
    mkdir -p releases
    mv "$upload/build" "$release"
  fi
  ln -sfn "$release" next
  mv -T next current
  # Keep the new release and the one it replaced, delete the rest.
  shopt -s nullglob
  for old in releases/*/; do
    old=${old%/}
    [[ "$base/$old" == "$release" || "$base/$old" == "$previous" ]] || rm -rf "$old"
  done
  echo "Deployed demo $name"
  exit 0
fi

# A rerun after a failed HTTP check must not replace an immutable release.
if diff -qr "$upload/build" current >/dev/null 2>&1; then
  echo 'Release already active'
else
  node /usr/local/lib/engender/journal-release.mjs deploy "$upload/build"
fi
