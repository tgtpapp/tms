#!/usr/bin/env bash
set -euo pipefail

ZIP_PATH="${1:-ai-icon-pack-01.zip}"
EXPECTED_BRANCH="feat/ai-icon-png-assets-20261231"
DEST="web/public/assets/ai-icon-packs/ai-3d-realistic"

if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
  echo "ERROR: Run this inside your local tgtpapp/tms clone." >&2; exit 1
fi
if [[ "$(git branch --show-current)" != "$EXPECTED_BRANCH" ]]; then
  echo "ERROR: Switch to PR branch first: git switch $EXPECTED_BRANCH" >&2; exit 1
fi
if [[ ! -f "$ZIP_PATH" ]]; then
  echo "ERROR: ZIP not found: $ZIP_PATH" >&2; exit 1
fi
command -v python3 >/dev/null || { echo "ERROR: python3 is required" >&2; exit 1; }
command -v unzip >/dev/null || { echo "ERROR: unzip is required" >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
unzip -q "$ZIP_PATH" -d "$TMP"

python3 - "$TMP" <<'PY'
import hashlib, json, struct, sys
from pathlib import Path
root=Path(sys.argv[1])
manifest=json.loads((root/'manifest.json').read_text())
expected={'home','ticket','bus','chart','settings'}
assets=manifest.get('assets', [])
if {a.get('glyph') for a in assets} != expected or len(assets) != 5:
    raise SystemExit('Manifest must contain exactly home, ticket, bus, chart, settings')
for a in assets:
    p=root/a['path']; b=p.read_bytes()
    if b[:8] != b'\x89PNG\r\n\x1a\n': raise SystemExit(f'Invalid PNG: {p.name}')
    w,h=struct.unpack('>II',b[16:24]); color_type=b[25]
    digest=hashlib.sha256(b).hexdigest()
    if (w,h)!=(1024,1024): raise SystemExit(f'Wrong dimensions: {p.name} {w}x{h}')
    if color_type not in (4,6): raise SystemExit(f'PNG lacks alpha channel: {p.name}')
    if digest != a['sha256']: raise SystemExit(f'SHA-256 mismatch: {p.name}')
    print(f'PASS {p.name}: {w}x{h}, alpha, sha256={digest}')
PY

mkdir -p "$DEST"
cp "$TMP"/*.png "$DEST/"
cp "$TMP/manifest.json" "$DEST/manifest.json"
cp "$TMP/QA-REPORT.md" "$DEST/QA-REPORT.md"

git add "$DEST"
if git diff --cached --quiet; then
  echo "No changes to commit; files already match the branch."
  exit 0
fi
git commit -m "feat(icons): add standalone PNG assets for AI 3D realistic pack"
git push origin "$EXPECTED_BRANCH"
echo "Pushed five verified standalone PNG assets to $EXPECTED_BRANCH."
