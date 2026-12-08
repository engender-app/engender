"""Forensic pull and grep of the .test app's private storage on a rooted emulator.

    python3 -I tests/android-tier/red-team-forensic.py emulator-5584 /abs/out-dir [word ...]

Pulls /data/data/<pkg>, /data/user_de/0/<pkg>, /data/misc/<pkg>*,
/sdcard/Android/data/<pkg> with `adb root`, then searches every file for each
word as ASCII, UTF-16LE and the three base64 alignments, case-insensitively
for the ASCII form. Prints one line per hit and a count per file tree. Exit
status 1 if anything is found. Refuses any serial that is not an emulator and
any package other than the .test id.
"""
import base64, os, re, subprocess, sys, tarfile, io, shutil

serial, out = sys.argv[1], sys.argv[2]
words = sys.argv[3:] or ['CANARY-ROSE-7731', 'zebrafish-lantern-4419', 'Marta', 'Jerzy', 'trans woman']
PKG = 'dev.engender.app.test'
if not re.fullmatch(r'emulator-\d+', serial):
    sys.exit('emulator serial only')


def adb(*a, **kw):
    return subprocess.run(['adb', '-s', serial, *a], capture_output=True, **kw)


adb('root')
shutil.rmtree(out, ignore_errors=True)
os.makedirs(out)
roots = [f'/data/data/{PKG}', f'/data/user_de/0/{PKG}', f'/sdcard/Android/data/{PKG}',
         f'/data/misc_ce/0/{PKG}', f'/data/system_ce/0/{PKG}']
for r in roots:
    ls = adb('shell', f'ls -d {r} 2>/dev/null').stdout.decode().strip()
    if not ls:
        continue
    # tar on device so permissions and hidden files survive, extract here
    tar = adb('exec-out', f'tar -cf - -C {os.path.dirname(r)} {os.path.basename(r)} 2>/dev/null').stdout
    name = r.strip('/').replace('/', '_')
    dest = os.path.join(out, name)
    os.makedirs(dest)
    with tarfile.open(fileobj=io.BytesIO(tar)) as t:
        t.extractall(dest, filter='tar')
    print('pulled', r, '->', dest)


def variants(w):
    b = w.encode()
    v = {'ascii': b, 'utf16le': w.encode('utf-16le')}
    for off in range(3):
        enc = base64.b64encode(b'x' * off + b)
        # drop the chars that depend on the padding bytes
        head = (off * 4 + 2) // 3 + (1 if off else 0)
        mid = enc[head:len(enc) - 4]
        if len(mid) >= 8:
            v[f'b64+{off}'] = mid
    return v


hits = 0
total = 0
for dp, _, fs in os.walk(out):
    for f in fs:
        p = os.path.join(dp, f)
        if os.path.islink(p):
            continue
        total += 1
        data = open(p, 'rb').read()
        low = data.lower()
        for w in words:
            for kind, pat in variants(w).items():
                found = (pat.lower() in low) if kind == 'ascii' else (pat in data)
                if found:
                    hits += 1
                    print('HIT', kind, repr(w), os.path.relpath(p, out))
print(f'scanned {total} files, {len(words)} words, {hits} hits')
sys.exit(1 if hits else 0)
