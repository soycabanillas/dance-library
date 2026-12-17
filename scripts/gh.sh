#!/bin/sh
# Runs gh as the GitHub account that owns this clone's `origin`, whichever gh account is active
# (docs/process.md § 10). Usage: sh scripts/gh.sh <gh arguments>, for example sh scripts/gh.sh pr view 3
set -eu
# Always the repository in this folder: GH_REPO (from a shell profile, say) would point gh elsewhere, and the merge
# guard checks this folder's PR (docs/process.md § 11, note 5).
unset GH_REPO
url=$(git config --get remote.origin.url 2>/dev/null || true)
owner=$(printf '%s\n' "$url" | sed -nE 's#^(https://github\.com/|git@github\.com:)([^/]+)/.*#\2#p')
if [ -z "$owner" ]; then
  exec gh "$@"
fi
if ! token=$(gh auth token --user "$owner" 2>/dev/null); then
  echo "gh is not signed in as $owner, the owner of origin. Run: gh auth login (and pick $owner)." >&2
  exit 1
fi
GH_TOKEN=$token exec gh "$@"
