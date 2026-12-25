"""Build or verify the store ZIP. No uploads, credentials or production writes."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
STORE = "jijknbffmnjebeklhmmfldhgkefgcdoo"
API = "https://api.x-history.robinren.me"
POLICY = "https://x-history.robinren.me/privacy.html"
MANIFEST = json.loads((ROOT / "manifest.json").read_text())
VERSION = MANIFEST["version"]
ZIP = ROOT / "dist" / f"x-history-{VERSION}.zip"
FILES = ["manifest.json", "LICENSE"]
FILES += [f"icons/icon{n}.png" for n in (16, 48, 128)]
FILES += ["src/" + name for name in (
    "background.js", "cloud.js", "content.css", "content.js", "history-start.js",
    "page-hook.js", "pro.html", "pro.css", "pro.js", "storage.js", "view-stability.js",
    "semantic/NOTICE.txt", "semantic/engine.js", "semantic/offscreen.html", "semantic/offscreen.js",
)]
FILES += ["src/semantic/assets/" + name for name in (
    "LICENSE", "config.json", "tokenizer.json", "tokenizer_config.json",
    "onnx/model_quantized.onnx", "transformers.min.js",
    "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm",
)]


def require(ok, reason):
    if not ok:
        raise SystemExit(reason)


def sources():
    require(re.fullmatch(r"\d+(?:\.\d+){0,3}", VERSION), "Invalid version")
    key = base64.b64decode(MANIFEST["key"], validate=True)
    prefix = hashlib.sha256(key).hexdigest()[:32]
    require("".join(chr(97 + int(c, 16)) for c in prefix) == STORE, "Wrong Web Store ID")
    require(MANIFEST["name"] == "X History", "Development build")
    require(set(MANIFEST["host_permissions"]) == {API + "/*", "https://x.com/*",
            "https://twitter.com/*"}, "Unexpected host permissions")
    require(f'const API = "{API}";' in (ROOT / "src/cloud.js").read_text(), "Wrong API origin")
    for name in FILES:
        path = ROOT / name
        require(path.is_file() and path.resolve() == path, f"Missing or linked file: {name}")
    subprocess.run(["node", "scripts/prepare-semantic.mjs", "--check"], cwd=ROOT, check=True)
    subprocess.run(["node", "scripts/scan-remote-code.mjs"], cwd=ROOT, check=True)


def verify(path):
    with zipfile.ZipFile(path) as archive:
        require(sorted(archive.namelist()) == sorted(FILES), "Unexpected ZIP contents")
        for name in FILES:
            with archive.open(name) as packed, (ROOT / name).open("rb") as source:
                while True:
                    part = source.read(1024 * 1024)
                    require(packed.read(1024 * 1024) == part, f"Stale ZIP entry: {name}")
                    if not part:
                        break


def build():
    ZIP.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ZIP.parent) as tmp:
        candidate = Path(tmp) / ZIP.name
        with zipfile.ZipFile(candidate, "w") as archive:
            for name in FILES:
                entry = zipfile.ZipInfo(name)
                entry.compress_type = zipfile.ZIP_DEFLATED
                entry.external_attr = 0o100644 << 16
                with (ROOT / name).open("rb") as source, archive.open(entry, "w") as dest:
                    shutil.copyfileobj(source, dest, 1024 * 1024)
        verify(candidate)
        candidate.replace(ZIP)
    checksum = hashlib.sha256()
    with ZIP.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            checksum.update(chunk)
    digest = checksum.hexdigest()
    ZIP.with_suffix(".zip.sha256").write_text(f"{digest}  {ZIP.name}\n")
    print(f"{ZIP.name}  {ZIP.stat().st_size:,} bytes  SHA256 {digest}")


def policy_matches(body):
    expected = (ROOT / "docs/privacy.html").read_bytes().strip()
    actual = body.strip()
    if actual == expected:
        return True
    # Cloudflare adds four agent search metadata tags immediately before the favicon.
    # Pin the exact insertion. Any changed metadata or other edit requires review.
    marker = b'<link rel="icon"'
    prefix, _, suffix = expected.partition(marker)
    if not suffix or not actual.startswith(prefix) or not actual.endswith(marker + suffix):
        return False
    addition = actual[len(prefix):-len(marker + suffix)]
    return hashlib.sha256(addition).hexdigest() == "c3cf22ed9230a473d7f2c533175ed167f5967992faf3a2093cd1c8ed617fb496"


def live():
    # A public probe cannot prove a real purchase or a verified webhook.
    problems = []
    if os.getenv("EXTENSION_ID", STORE) != STORE:
        problems.append("Wrong destination extension ID")
    if os.getenv("XH_LIVE_VERIFIED_VERSION") != VERSION:
        problems.append(f"Live Pro billing and backend have not been confirmed for {VERSION}")
    for url, status in [(API + "/me", "401"), (POLICY, "200")]:
        response = subprocess.run(["curl", "-sS", "--max-time", "15", "-w", "%{http_code}",
                                   url], capture_output=True)
        body, actual = response.stdout[:-3], response.stdout[-3:].decode()
        if response.returncode or actual != status:
            problems.append(f"{url} expected HTTP {status}, received {actual or 'no response'}")
        elif url == POLICY and not policy_matches(body):
            problems.append("Public privacy policy differs from docs/privacy.html")
        elif url != POLICY and b"Please sign in." not in body:
            problems.append("Unexpected API response")
    if problems:
        raise SystemExit("Release held:\n- " + "\n- ".join(problems))
    print("Deployment checks passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["pack", "check", "live"])
    action = parser.parse_args().action
    if action == "live":
        live()
    else:
        sources()
        if action == "pack":
            build()
        else:
            verify(ZIP)
            print(f"Verified {len(FILES)} files for {STORE} v{VERSION}")
