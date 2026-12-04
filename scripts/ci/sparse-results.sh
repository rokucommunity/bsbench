#!/usr/bin/env bash
# Widen a sparse checkout of bsbench-results to just what a build needs, so builds stay fast as years of raw data pile up:
#   - catalog/, rollups/ and aliases.json (small; the checkout already includes them)
#   - raw runs for the current year
#   - raw runs for any finished year that has no rollup cache yet (e.g. right after New Year), so it can be cached
#   - with --all: every year (for the monthly full rebuild of the caches)
#
# usage: scripts/ci/sparse-results.sh <results-checkout-dir> [--all]
set -euo pipefail
dir="$1"
mode="${2:-}"
cd "$dir"

if [ "$mode" = "--all" ]; then
    git sparse-checkout disable
    echo "Checked out every year of raw runs"
    exit 0
fi

year="$(date -u +%Y)"
paths=("runs/$year")
# finished years in the repo (read from git, not the working tree, since they aren't checked out)
for y in $(git ls-tree -d --name-only HEAD runs/ 2>/dev/null | sed 's#runs/##'); do
    if [ "$y" -lt "$year" ] && ! git cat-file -e "HEAD:rollups/$y/runs.json" 2>/dev/null; then
        paths+=("runs/$y")
    fi
done
git sparse-checkout add "${paths[@]}"
echo "Checked out raw runs for: ${paths[*]}"
