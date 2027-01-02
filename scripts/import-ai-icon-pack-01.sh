#!/usr/bin/env bash
set -euo pipefail

ZIP_PATH="${1:-ai-icon-pack-01.zip}"
EXPECTED_BRANCH="feat/ai-icon-png-assets-20261231"
DEST="web/public/assets/ai-icon-packs/ai-3d-realistic"
ROOT_MANIFEST="web/public/assets/ai-icon-packs/manifest.json"

if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
  echo "ERROR: Run inside your local tgtpapp/tms clone." >&2; exit 1
fi
if [[ "$(git branch --show-current)" != "$EXPECTED_BRANCH" ]]; then
  echo "ERROR: Switch to PR branch first: git switch $EXPECTED_BRANCH" >&2; exit 1
fi
[[ -f "$ZIP_PATH" ]] || { echo "ERROR: ZIP not found: $ZIP_PATH" >&2; exit 1; }
[[ -f "$ROOT_MANIFEST" ]] || { echo "ERROR: Root 58-artwork manifest not found." >&2; exit 1; }
command -v python3 >/dev/null
command -v unzip >/dev/null

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
unzip -q "$ZIP_PATH" -d "$TMP"

python3 - "$TMP" "$ROOT_MANIFEST" "$DEST" <<'PY'
import hashlib, json, struct, sys, shutil
from pathlib import Path
src, manifest_path, dest = map(Path, sys.argv[1:])
source_manifest=json.loads((src/'manifest.json').read_text())
assets=source_manifest.get('assets', [])
expected={'home','ticket','bus','chart','settings'}
if {a.get('glyph') for a in assets} != expected or len(assets) != 5:
    raise SystemExit('Source ZIP must contain exactly home, ticket, bus, chart, settings.')
root=json.loads(manifest_path.read_text())
existing={(a.get('pack'),a.get('glyph')):a for a in root.get('assets',[])}
dest.mkdir(parents=True,exist_ok=True)
# Preserve the two Home PNGs already recorded in the authoritative 58-file manifest.
# The recovered ZIP has a different Home SHA, so it must not overwrite either one.
for a in assets:
    glyph=a['glyph']; p=src/a['path']; b=p.read_bytes()
    if b[:8] != b'\x89PNG\r\n\x1a\n': raise SystemExit(f'Invalid PNG: {p.name}')
    w,h=struct.unpack('>II',b[16:24]); bit_depth=b[24]; color_type=b[25]
    digest=hashlib.sha256(b).hexdigest()
    if (w,h)!=(1024,1024) or bit_depth!=8 or color_type!=6:
        raise SystemExit(f'{p.name}: expected 1024x1024 RGBA8, got {w}x{h}, depth={bit_depth}, color={color_type}')
    if digest != a['sha256'] or len(b) != a['byteSize']:
        raise SystemExit(f'{p.name}: source manifest SHA/byte size mismatch')
    print(f'VERIFIED {p.name}: {len(b)} bytes, SHA-256 {digest}')
    if glyph == 'home':
        print('PRESERVED existing manifest Home asset; ZIP Home has a different SHA-256 and is not copied.')
        continue
    key=('ai-3d-realistic',glyph)
    entry={
      'pack':'ai-3d-realistic','glyph':glyph,
      'path':f'assets/ai-icon-packs/ai-3d-realistic/{glyph}.png',
      'width':1024,'height':1024,'format':'PNG','colorType':'RGBA','alphaChannel':True,
      'bytes':len(b),'sha256':digest,'generatedByAI':True,'generatedFromGeometry':False,
      'sourceFile':a.get('source',p.name),'recoveryArchive':'ai-icon-pack-01.zip'
    }
    if key in existing:
        if existing[key].get('sha256') != digest:
            raise SystemExit(f'Existing manifest entry conflicts for {glyph}; refusing to overwrite.')
        print(f'ALREADY PRESENT {glyph}')
    else:
        shutil.copy2(p,dest/f'{glyph}.png')
        root.setdefault('assets',[]).append(entry)
        existing[key]=entry
        print(f'ADDED {glyph}.png')
# Keep a copy of the source QA record for provenance, not as a substitute for the central validator.
shutil.copy2(src/'QA-REPORT.md',dest/'SOURCE-QA-REPORT.md')
manifest_path.write_text(json.dumps(root,ensure_ascii=False,indent=2)+'\n')
PY

git add "$DEST" "$ROOT_MANIFEST"
if git diff --cached --quiet; then
  echo "No new artwork to commit; matching files are already present."
  exit 0
fi
git commit -m "feat(icons): recover four standalone assets for AI 3D realistic pack"
git push origin "$EXPECTED_BRANCH"
echo "Pushed four verified PNGs (ticket, bus, chart, settings). Existing Home assets were preserved."
echo "This is a partial recovery only; the full PR acceptance target remains 58 PNGs."
