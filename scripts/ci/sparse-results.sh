#!/usr/bin/env bash
# Widen a sparse checkout of bsbench-results to just what a build needs, so builds stay fast as years of raw data pile up:
#   - catalog/ and aliases.json (small; the checkout already includes them)
#   - raw runs for the current year
#   - raw runs for any finished year with no rollup cache (right after New Year, or after the Actions cache was lost or
#     the rollup format changed), so it can be cached
#   - with --all: every year (for the monthly full rebuild of the caches)
#
# usage: scripts/ci/sparse-results.sh <results-checkout-dir> <rollup-cache-dir> [--all]
set -euo pipefail
dir="$1"
cache_dir="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
mode="${3:-}"

if [ "$mode" = "--all" ]; then
    git -C "$dir" sparse-checkout disable
    echo "Checked out every year of raw runs"
    exit 0
fi

# years in the repo, read from git rather than the working tree, since they aren't checked out
stored_years="$(git -C "$dir" ls-tree -d --name-only HEAD runs/ 2>/dev/null | sed 's#runs/##' | tr '\n' ' ')"
# the rollup code knows which caches are valid for its format version
needed="$(npx ts-node scripts/src/site/rollup.ts years-needed --cache-dir "$cache_dir" $stored_years)"
paths=()
for y in $needed; do
    paths+=("runs/$y")
done
git -C "$dir" sparse-checkout add "${paths[@]}"
echo "Checked out raw runs for: ${paths[*]}"
