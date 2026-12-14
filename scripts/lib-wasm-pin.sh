#!/bin/bash
# Read one toolchain pin from wasm-size.json. The caller sets PROJECT_ROOT.

read_pin() {
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["toolchain"][sys.argv[2]])' \
    "$PROJECT_ROOT/wasm-size.json" "$1"
}

# Print one line per row of the `builds` key of wasm-size.json, in build order:
# name|crate|features (comma list)|simdFeature|targetFeature|target|outDir|outName|optimize|dev|factory|lock
# Booleans print as 1 or 0. A missing key, a missing field or a wrong type names the culprit
# on stderr and fails.
read_builds() {
  python3 - "$PROJECT_ROOT/wasm-size.json" <<'PY'
import json, sys

def fail(message):
    sys.stderr.write("wasm-size.json: " + message + "\n")
    sys.exit(1)

with open(sys.argv[1], encoding="utf-8") as handle:
    manifest = json.load(handle)
builds = manifest.get("builds") if isinstance(manifest, dict) else None
if not isinstance(builds, list):
    fail("the key builds is missing or is not a list")
strings = ("name", "crate", "target", "outDir", "outName")
flags = ("optimize", "dev", "factory", "lock")
for index, entry in enumerate(builds):
    if not isinstance(entry, dict):
        fail("builds[%d] is not an object" % index)
    label = "builds[%d] (%s)" % (index, entry.get("name", "?"))
    for key in strings + flags + ("features",):
        if key not in entry:
            fail("%s has no %s" % (label, key))
    for key in strings:
        if not isinstance(entry[key], str) or entry[key] == "":
            fail("%s: %s must be a non-empty string" % (label, key))
    for key in flags:
        if not isinstance(entry[key], bool):
            fail("%s: %s must be true or false" % (label, key))
    features = entry["features"]
    if not isinstance(features, list) or not all(isinstance(f, str) and f for f in features):
        fail("%s: features must be a list of names" % label)
    simd = entry.get("simdFeature", "")
    if not isinstance(simd, str):
        fail("%s: simdFeature must be a string" % label)
    target_feature = entry.get("targetFeature", "")
    if not isinstance(target_feature, str):
        fail("%s: targetFeature must be a string" % label)
    if entry["target"] not in ("web", "nodejs"):
        fail("%s: target must be web or nodejs" % label)
    cells = [entry["name"], entry["crate"], ",".join(features), simd, target_feature, entry["target"],
             entry["outDir"], entry["outName"]] + [("1" if entry[k] else "0") for k in flags]
    if any("|" in cell or "\n" in cell for cell in cells):
        fail("%s: a field holds | or a newline" % label)
    print("|".join(cells))
PY
}
