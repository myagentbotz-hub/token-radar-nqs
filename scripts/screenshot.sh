#!/bin/sh
# Regenerate the three screenshots in a real browser, then rebuild the dossier.
# Open out/dashboard/index.html at 1440x900 and capture:
#   1-board.png    the board (no hash)
#   2-detail.png   the detail view for the top protocol (#p=sentora-curator)
#   3-filtered.png a filtered view (#category=Risk%20Curators)
# Save them into screenshots/ (1440x900, PNG, each under 512 KiB), then:
#   node main.ts --kit <kit> --out out
set -eu
cd "$(dirname "$0")/.."
echo "Open out/dashboard/index.html in Chrome/Firefox at 1440x900 and save:"
echo "  1-board.png    (no hash)"
echo "  2-detail.png   (#p=sentora-curator)"
echo "  3-filtered.png (#category=Risk%20Curators)"
echo "into screenshots/, then run: node main.ts --kit <kit> --out out"
