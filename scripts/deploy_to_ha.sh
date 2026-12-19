#!/bin/bash
# Copy custom_components/keymaster to the Home Assistant config share.
# Never deletes anything from the target.
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/custom_components/keymaster"
PARENT="/Volumes/config/custom_components"
DEST="$PARENT/keymaster"

if [ ! -f "$SRC/manifest.json" ]; then
    echo "ERROR: $SRC/manifest.json not found." >&2
    exit 1
fi
if [ ! -d "$PARENT" ]; then
    echo "ERROR: $PARENT is not a directory (is the share mounted?)." >&2
    exit 1
fi

mkdir -p "$DEST"
# --inplace: rsync's temp file ".__init__.py.XXXX" starts with "._", which the share refuses.
rsync -rt --inplace --exclude '__pycache__' --exclude '.DS_Store' "$SRC/" "$DEST/"

# Verify: diff exits 1 on differences (ok), 2 on real errors (fail).
DIFF_RC=0
DIFF_OUT="$(diff -rq -x __pycache__ -x .DS_Store "$SRC" "$DEST" 2>&1)" || DIFF_RC=$?
if [ "$DIFF_RC" -gt 1 ]; then
    echo "ERROR: diff failed (exit $DIFF_RC) during verification:" >&2
    echo "$DIFF_OUT" >&2
    exit 1
fi
ONLY_TARGET="$(printf '%s\n' "$DIFF_OUT" | grep -F "Only in $DEST" || true)"
PROBLEMS="$(printf '%s\n' "$DIFF_OUT" | grep -v -F "Only in $DEST" | grep -v '^$' || true)"

if [ -n "$ONLY_TARGET" ]; then
    echo "Note: files only in target, left in place:"
    echo "$ONLY_TARGET"
fi
if [ -n "$PROBLEMS" ]; then
    echo "ERROR: verification failed, target is missing or differs from source:" >&2
    echo "$PROBLEMS" >&2
    exit 1
fi

echo "Success: deployed keymaster to $DEST. Restart Home Assistant to load the change."
