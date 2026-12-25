#!/usr/bin/env bash
# Build the public test page and put it in a checkout of its repository, ready to commit.
# It is the real app with a pretend server inside: no real list, code or key is involved.
# Usage: deploy/test-site.sh ../grocery-prototype
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
site=$(cd -- "${1:?checkout of the test page}" && pwd)
[[ $(git -C "$site" remote get-url origin) == *grocery-prototype* ]] || {
  echo "$site is not the test page's repository" >&2
  exit 1
}
[[ -z $(git -C "$site" status --porcelain) ]] || {
  echo "$site has changes that are not committed" >&2
  exit 1
}

cd "$root/app"
npm run --silent build:demo
git -C "$site" rm -rq --ignore-unmatch .
cp -R test-results/demo/. "$site"
touch "$site/.nojekyll"
git -C "$site" add -A
git -C "$site" status --short | grep -v fonts/ || true
