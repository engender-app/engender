#!/bin/bash
# Builds the WebAssembly modules engender ships from their upstream
# sources with Debian trixie's emscripten 3.1.69 and clang 17, so F-Droid
# can rebuild them and get the same bytes. Runs as any user on Debian
# trixie with the packages in debian-packages installed. scripts/wasm.mjs
# runs it.
#
# usage: build.sh <output directory>
set -euo pipefail

here=$(dirname "$(realpath "$0")")
out=$(realpath -m "$1")
# Always under /tmp, whatever TMPDIR says: emscripten names its own system
# library sources by a path relative to its cache, so the depth of this
# directory ends up in the wasm.
work=$(mktemp -d /tmp/engender-wasm.XXXXXX)
trap 'rm -rf "$work"' EXIT
jobs=$(nproc)

# Debian freezes emscripten's library cache; build the system libraries
# into our own cache instead. Two upstream scripts look for an emsdk
# checkout, so give them one laid out over Debian's files.
grep -v FROZEN_CACHE /usr/share/emscripten/.emscripten > "$work/emscripten.config"
export EM_CONFIG=$work/emscripten.config EM_CACHE=$work/emcache
mkdir -p "$work/emsdk/upstream"
touch "$work/emsdk/emsdk_env.sh"
ln -s /usr/share/emscripten "$work/emsdk/upstream/emscripten"
ln -s /usr/lib/llvm-19/bin "$work/emsdk/upstream/bin"
export EMSDK=$work/emsdk
# Assert messages carry their source file's path, and this directory's
# name is random: map it to one fixed name so the bytes do not depend on
# where or when the build ran.
export EMCC_CFLAGS="-ffile-prefix-map=$work=/build"
emcc --version | head -n 1

fetch() { # url sha256 file
  curl -fsSL -o "$3" "$1"
  echo "$2  $3" | sha256sum -c --quiet -
}
clone() { # url commit dir
  git clone -q "$1" "$3"
  git -C "$3" -c advice.detachedHead=false checkout -q "$2"
}

mkdir -p "$out"
find "$out" -mindepth 1 -delete
dpkg-query -W -f '${Package} ${Version}\n' emscripten binaryen clang-19 lld-19 llvm-19 clang-17 lld-17 > "$out/toolchain.txt"

# SQLite3 Multiple Ciphers 2.2.4 on SQLite 3.50.4, built by SQLite's own
# ext/wasm makefile the way sqlite3mc's release builds it: the cipher
# amalgamation goes in as sqlite3-see.c and its sqlite3mc_* functions are
# exported and bound in the JS API.
cd "$work"
fetch https://sqlite.org/2025/sqlite-src-3500400.zip \
  b7b4dc060f36053902fb65b344bbbed592e64b2291a26ac06fe77eec097850e9 sqlite.zip
fetch https://github.com/utelle/SQLite3MultipleCiphers/releases/download/v2.2.4/sqlite3mc-2.2.4-sqlite-3.50.4-amalgamation.zip \
  60f90e7c20c4dc8d842f48492fab9a6b238b9f75279317c965f509ec7ac90536 sqlite3mc.zip
unzip -q sqlite.zip
unzip -q sqlite3mc.zip -d sqlite3mc
cd sqlite-src-3500400
# engender's changes to the OPFS pool, explained in the patch.
patch -s -p1 < "$here/sqlite-opfs-sahpool.patch"
./configure --enable-all > /dev/null
make sqlite3.c > /dev/null
cp ../sqlite3mc/sqlite3mc_amalgamation.c sqlite3-see.c
cp ../sqlite3mc/sqlite3mc_amalgamation.h sqlite3.h
mc=(cipher_count cipher_index cipher_name config config_cipher codec_data version vfs_create vfs_destroy vfs_shutdown)
printf '_sqlite3mc_%s\n' "${mc[@]}" >> ext/wasm/api/EXPORTED_FUNCTIONS.sqlite3-see
python3 - <<'PY'
p = 'ext/wasm/api/sqlite3-api-glue.c-pp.js'
s = open(p).read()
a = '      ["sqlite3_activate_see", undefined, "string"]\n'
b = '''      ["sqlite3_activate_see", undefined, "string"],
      ["sqlite3mc_cipher_count", "int"],
      ["sqlite3mc_cipher_index", "int", "string"],
      ["sqlite3mc_cipher_name", "string", "int"],
      ["sqlite3mc_config", "int", "sqlite3*", "string", "int"],
      ["sqlite3mc_config_cipher", "int", "sqlite3*", "string", "string", "int"],
      ["sqlite3mc_codec_data", "string", "sqlite3*", "string", "string"],
      ["sqlite3mc_version", "string"],
      ["sqlite3mc_vfs_create", "int", "string", "int"],
      ["sqlite3mc_vfs_destroy", undefined, "string"],
      ["sqlite3mc_vfs_shutdown", undefined]
'''
assert s.count(a) == 1
open(p, 'w').write(s.replace(a, b))
p = 'ext/wasm/GNUmakefile'
s = open(p).read()
for a in ('SQLITE_OPT.common += -DSQLITE_WASM_ENABLE_C_TESTS\n', '\t\t-DSQLITE_TEMP_STORE=3\n'):
    assert s.count(a) == 1
    s = s.replace(a, a[:-1] + ' -D__WASM__\n')
open(p, 'w').write(s)
# Trixie's binaryen 120 predates this flag; --all-features already
# enables bulk memory.
p = 'ext/wasm/mkwasmbuilds.c'
s = open(p).read()
a = '"--enable-bulk-memory-opt " /* required */'
assert s.count(a) == 1
open(p, 'w').write(s.replace(a, ''))
PY
make -C ext/wasm dist > "$work/sqlite.log" 2>&1 || { tail -n 40 "$work/sqlite.log"; exit 1; }
unzip -q ext/wasm/sqlite-wasm-see-3500400.zip -d "$work/sqlite-dist"
cp -r "$work/sqlite-dist/sqlite-wasm-see-3500400/jswasm" "$out/sqlite3"

# tesseract.js-core 7.0.0. Two of its build switches change for this
# toolchain: Debian's closure-compiler is too old for emscripten 3.1.69, so
# the JS is left unminified as upstream builds it off Linux, and 3.1.69
# cannot build the relaxed-SIMD variants, which engender does not ship.
cd "$work"
clone https://github.com/naptha/tesseract.js-core.git acffef2b66eb44a31df297e11d905f4b39001068 tesseract
git -C tesseract submodule -q update --init
sed -i -e 's/if \[\[ "\$OSTYPE" == "linux-gnu"\* \]\] && \[ \$BUILD_WASM = 1 \]; then/if false; then/' \
  -e 's/^BUILD_WASM_RELAXED_SIMD=1$/BUILD_WASM_RELAXED_SIMD=0/' tesseract/build-scripts/var.sh
grep -q '^if false; then' tesseract/build-scripts/var.sh
grep -q '^BUILD_WASM_RELAXED_SIMD=0$' tesseract/build-scripts/var.sh
(cd tesseract && bash ./build.sh) > "$work/tesseract.log" 2>&1 || { tail -n 40 "$work/tesseract.log"; exit 1; }
cp tesseract/third_party/tesseract/build/bin/tesseract-core.wasm.js "$out/"

# pdf.js's OpenJPEG decoder, as pdf.js.openjpeg builds it: OpenJPEG 2.5.3
# with its buffer-stream patch, linked with pdf.js's decoder.c.
cd "$work"
clone https://github.com/mozilla/pdf.js.openjpeg.git 154e3b397c5b4f22d4f93e3cd8bacde090d6e453 pdfjs-openjpeg
clone https://github.com/uclouvain/openjpeg.git 6e92b398dc8e0bf1c2d39dc01f4e9f94b15e75f7 openjpeg
git -C openjpeg apply ../pdfjs-openjpeg/0001-Add-support-for-buffer-based-stream-see-https-github.patch
(
  mkdir openjpeg/build && cd openjpeg/build
  emcmake cmake .. -DCMAKE_C_FLAGS="-O3 -msimd128 -msse" -DBUILD_SHARED_LIBS=OFF \
    -DBUILD_STATIC_LIBS=ON -DOPJ_USE_THREAD=OFF -DCMAKE_BUILD_TYPE=Release
  emmake make -j"$jobs" openjp2
  INPUT=$work/pdfjs-openjpeg/src OUTPUT=$out OPENJPEG=$work/openjpeg sh "$work/pdfjs-openjpeg/compile.sh"
) > "$work/openjpeg.log" 2>&1 || { tail -n 40 "$work/openjpeg.log"; exit 1; }

# hash-wasm 4.12.0, built by its own makefile with clang 17 as its releases
# are, which gives the same bytes as the base64 copies in its dist. The
# makefile names the /app directory of upstream's Docker image. clang runs
# wasm-opt over its output whenever PATH has one, and binaryen above puts
# one in /usr/bin while upstream's image has none. So make gets a PATH of
# clang 17, the linker under the name Debian's clang calls it by, and the
# two other tools the makefile runs.
cd "$work"
clone https://github.com/Daninet/hash-wasm.git 373b796205ab55fb4a657374dad6ea589bf75815 hash-wasm
sed -i "s#/app/#$work/hash-wasm/#g" hash-wasm/scripts/Makefile-clang
mkdir -p hash-wasm/wasm "$work/hash-wasm-bin"
ln -s /usr/bin/wasm-ld-17 /usr/bin/sha1sum /usr/bin/stat "$work/hash-wasm-bin/"
PATH=/usr/lib/llvm-17/bin:$work/hash-wasm-bin /usr/bin/make -C hash-wasm -f scripts/Makefile-clang all \
  > "$work/hash-wasm.log" 2>&1 || { tail -n 40 "$work/hash-wasm.log"; exit 1; }
cp -r hash-wasm/wasm "$out/hash-wasm"

cd "$out"
if grep -rlF "$work" .; then
  echo "build.sh: the files above still name the build directory" >&2
  exit 1
fi
find . -type f ! -name SHA256SUMS -printf '%P\n' | LC_ALL=C sort | xargs sha256sum > SHA256SUMS
cat SHA256SUMS
