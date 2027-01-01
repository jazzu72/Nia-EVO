#!/bin/bash
set -euo pipefail

STUDIO="products/polish-os/app/web/quantum-studio"
OUT="products/polish-os/build"
ZIP_NAME="polish-quantum-studio.zip"

echo "=============================================="
echo " POLISH QUANTUM STUDIO — PRODUCTION BUILD"
echo "=============================================="

rm -rf "$OUT"
mkdir -p "$OUT/quantum-studio"

echo "[1/6] Copying Studio..."
cp "$STUDIO/index.html" "$STUDIO/game-model.json" "$STUDIO/quantum-map.json" "$STUDIO/scene.json" "$STUDIO/health.json" "$OUT/quantum-studio/"

echo "[2/6] Validating JSON..."
python3 - <<'PY'
import json
from pathlib import Path

root=Path("products/polish-os/build/quantum-studio")

for name in ["game-model.json","quantum-map.json","scene.json","health.json"]:
    json.loads((root/name).read_text())
    print("PASS:",name)

m=json.loads((root/"quantum-map.json").read_text())
chapters=[n["data"] for n in m["nodes"] if n.get("data",{}).get("id")]
branches=sum(len(c.get("choices",[])) for c in chapters)

assert len(chapters)==3, f"Expected 3 chapters, got {len(chapters)}"
assert branches==6, f"Expected 6 branches, got {branches}"

print("CHAPTERS:",len(chapters))
print("BRANCHES:",branches)
PY

echo "[3/6] Validating authoring bindings..."
grep -q "QUANTUM-LIVE-GRAPH-BINDING" "$OUT/quantum-studio/index.html"
grep -q "QUANTUM-BRANCH-INTERACTION" "$OUT/quantum-studio/index.html"
grep -q "sourcePolicy:\"READ_ONLY\"" "$OUT/quantum-studio/index.html"

echo "PASS: Live graph binding"
echo "PASS: Branch interaction"
echo "PASS: Read-only policy"

echo "[4/6] Creating package..."
cd "$OUT"
rm -f "$ZIP_NAME"
zip -qr "$ZIP_NAME" quantum-studio
cd ~/nia-capital-os

echo "[5/6] Verifying package..."
unzip -t "$OUT/$ZIP_NAME" >/dev/null
echo "PASS: ZIP integrity"

echo "[6/6] Checking live Studio..."
curl -fsS -o /dev/null -w "STUDIO 3316: HTTP %{http_code}\n" http://127.0.0.1:3316/
curl -fsS -o /dev/null -w "QUANTUM MAP: HTTP %{http_code}\n" http://127.0.0.1:3316/quantum-map.json

echo
echo "=============================================="
echo " POLISH QUANTUM STUDIO BUILD: PASS"
echo "=============================================="
echo "BUILD:   $OUT/quantum-studio"
echo "PACKAGE: $OUT/$ZIP_NAME"
echo "PORT:    3316"
echo "RUNTIME: Money Munchkins"
echo "SOURCE:  READ ONLY"
ls -lh "$OUT/$ZIP_NAME"
