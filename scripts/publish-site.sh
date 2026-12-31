#!/usr/bin/env bash
# Builds the page and publishes it to the gh-pages branch, which GitHub Pages serves. This pushes to the public remote.
set -euo pipefail
cd "$(dirname "$0")/.."
origin=$(git remote get-url origin)
VITE_REPO_URL="${origin%.git}" npx vite build web
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
cp -R web/dist/. "$out"
touch "$out/.nojekyll"
# The author of the last commit, which also works where no git identity is configured.
name=$(git log -1 --format=%an)
email=$(git log -1 --format=%ae)
git -C "$out" init -q -b gh-pages
git -C "$out" add -A
git -C "$out" -c user.name="$name" -c user.email="$email" commit -qm "site: built from $(git rev-parse --short HEAD)"
git -C "$out" push -qf "$origin" gh-pages
echo "published $(git rev-parse --short HEAD)"
